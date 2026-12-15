/* 任务与互斥：每个调用都是一个任务；到同步时限还没完成就交回任务号，任务继续执行。 */
"use strict";

const { CocosMcpError, ERROR_CODES, toWireError } = require("./errors");

/** 按键排队的互斥锁。多个键按字典序获取，避免死锁。 */
class KeyedLocks {
    constructor() {
        this.tails = new Map();
        this.holders = new Map();
    }

    async acquire(keys, owner, onWait) {
        const sorted = Array.from(new Set(keys)).sort();
        const releases = [];
        try {
            for (const key of sorted) {
                const previous = this.tails.get(key) || Promise.resolve();
                let release;
                const current = new Promise((resolve) => { release = resolve; });
                const tail = previous.then(() => current);
                this.tails.set(key, tail);
                if (this.holders.has(key) && onWait) onWait(key, this.holders.get(key));
                await previous;
                this.holders.set(key, owner);
                releases.push(() => {
                    if (this.holders.get(key) === owner) this.holders.delete(key);
                    if (this.tails.get(key) === tail) this.tails.delete(key);
                    release();
                });
            }
        } catch (error) {
            releases.reverse().forEach((fn) => fn());
            throw error;
        }
        let released = false;
        return () => {
            if (released) return;
            released = true;
            releases.reverse().forEach((fn) => fn());
        };
    }

    snapshot() {
        return Object.fromEntries(this.holders);
    }
}

const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);

class JobManager {
    /**
     * @param {{now?: () => number, retainMs?: number, maxFinished?: number, onFinish?: (job: object) => void}} [options]
     */
    constructor(options = {}) {
        this.now = options.now || Date.now;
        this.retainMs = options.retainMs || 60 * 60 * 1000;
        this.maxFinished = options.maxFinished || 200;
        this.onFinish = options.onFinish || (() => {});
        this.jobs = new Map();
        this.locks = new KeyedLocks();
        this.seq = 0;
    }

    /**
     * 启动任务。run(ctx) 返回结果；ctx.setPhase 更新阶段；ctx.signal 在取消时触发。
     */
    start({ tool, summary, lockKeys = [], run }) {
        const id = `j${(++this.seq).toString(36)}-${this.now().toString(36).slice(-4)}`;
        const controller = new AbortController();
        const job = {
            id,
            tool,
            summary: summary || "",
            status: "queued",
            phase: lockKeys.length ? "waiting-lock" : "starting",
            phaseDetail: undefined,
            createdAt: this.now(),
            startedAt: undefined,
            endedAt: undefined,
            result: undefined,
            error: undefined,
            controller,
            promise: null,
        };
        this.jobs.set(id, job);
        const ctx = {
            jobId: id,
            signal: controller.signal,
            setPhase: (phase, detail) => {
                if (TERMINAL.has(job.status)) return;
                job.phase = phase;
                job.phaseDetail = detail;
            },
            throwIfCancelled: () => {
                if (controller.signal.aborted) throw new CocosMcpError(ERROR_CODES.CANCELLED, "job cancelled");
            },
        };
        job.promise = (async () => {
            let release = null;
            try {
                if (lockKeys.length) {
                    release = await this.locks.acquire(lockKeys, id, (key, holder) => ctx.setPhase("waiting-lock", { key, holder }));
                }
                ctx.throwIfCancelled();
                job.status = "running";
                job.startedAt = this.now();
                if (job.phase === "waiting-lock") ctx.setPhase("running");
                const result = await run(ctx);
                if (job.status === "cancelled") return;
                job.status = "succeeded";
                job.result = result;
            } catch (error) {
                if (job.status === "cancelled") return;
                job.status = error && error.code === ERROR_CODES.CANCELLED ? "cancelled" : "failed";
                job.error = toWireError(error);
            } finally {
                if (release) release();
                if (!job.endedAt) job.endedAt = this.now();
                if (job.status !== "cancelled") job.phase = "done";
                this.onFinish(job);
                this.prune();
            }
        })();
        return job;
    }

    get(id) {
        const job = this.jobs.get(id);
        if (!job) throw new CocosMcpError(ERROR_CODES.NOT_FOUND, `job ${id} not found (finished jobs are kept ${Math.round(this.retainMs / 60000)} minutes)`);
        return job;
    }

    isDone(job) {
        return TERMINAL.has(job.status);
    }

    /** 等任务结束，最多 waitMs；返回是否已结束。 */
    async wait(job, waitMs, signal) {
        if (this.isDone(job)) return true;
        let timer;
        let onAbort;
        const timeout = new Promise((resolve) => {
            timer = setTimeout(() => resolve(false), Math.max(0, waitMs));
            if (signal) {
                onAbort = () => resolve(false);
                signal.addEventListener("abort", onAbort, { once: true });
            }
        });
        const done = await Promise.race([job.promise.then(() => true), timeout]);
        clearTimeout(timer);
        if (signal && onAbort) signal.removeEventListener("abort", onAbort);
        return done || this.isDone(job);
    }

    cancel(id) {
        const job = this.get(id);
        if (this.isDone(job)) return job;
        job.status = "cancelled";
        job.endedAt = this.now();
        job.error = { code: ERROR_CODES.CANCELLED, message: "job cancelled", retryable: false };
        job.controller.abort();
        return job;
    }

    running() {
        return Array.from(this.jobs.values()).filter((job) => !this.isDone(job));
    }

    /** 对外的任务视图；未结束时附带建议的重试间隔。 */
    view(job, { includeResult = true } = {}) {
        const now = this.now();
        const view = {
            jobId: job.id,
            tool: job.tool,
            status: job.status,
            phase: job.phase,
            elapsedMs: (job.endedAt || now) - job.createdAt,
        };
        if (job.summary) view.summary = job.summary;
        if (job.phaseDetail !== undefined) view.phaseDetail = job.phaseDetail;
        if (!this.isDone(job)) {
            view.retryAfterMs = view.elapsedMs < 10000 ? 2000 : 5000;
        } else if (job.status === "succeeded" && includeResult) {
            view.result = job.result;
        } else if (job.error) {
            view.error = job.error;
        }
        return view;
    }

    prune() {
        const now = this.now();
        const finished = Array.from(this.jobs.values()).filter((job) => this.isDone(job));
        finished.sort((a, b) => a.endedAt - b.endedAt);
        const overflow = finished.length - this.maxFinished;
        finished.forEach((job, index) => {
            if (index < overflow || now - job.endedAt > this.retainMs) this.jobs.delete(job.id);
        });
    }
}

module.exports = { JobManager, KeyedLocks };
