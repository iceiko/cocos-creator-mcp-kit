#!/usr/bin/env node
// Deterministic judge calibration. No model or client account required.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { compare, freshJson, judge, prepare, record as recordStage, tasks } from './check.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.resolve(here, '../tools/cocos-mcp/cli.js');
const run = promisify(execFile);
const { values } = parseArgs({ options: { engine: { type: 'string' }, help: { type: 'boolean' } } });
if (values.help) {
    console.log('node bench/replay.mjs [--engine <Creator 3.8.8 engine folder>]');
    process.exit(0);
}
const engine = values.engine && fs.realpathSync.native(values.engine);
if (engine) assert(fs.existsSync(path.join(engine, 'bin/.cache/dev/editor/loader.js')), 'Expected the Creator 3.8.8 engine folder');
const results = [];

function single(task) {
    const { id, projects } = prepare(task, false);
    return { id, task, project: projects.a };
}

function record(trial, scenario, stage, expected, issue) {
    const outcome = judge(trial.id, 'a', stage);
    assert.equal(outcome.ok, expected, `${trial.id} ${scenario} ${JSON.stringify(outcome.diagnostics)}`);
    if (issue) assert.equal(outcome.checks[issue], false, scenario);
    assert.equal(outcome.measurements.elapsedMs, null);
    assert.equal(outcome.measurements.costUsd, null);
    const evidence = path.join(path.dirname(trial.project), scenario + '.json');
    freshJson(evidence, outcome);
    results.push({ task: trial.task, scenario, stage, expected, observed: outcome.ok,
        diagnostics: outcome.diagnostics, report: path.relative(here, evidence).split(path.sep).join('/') });
}

function writeJson(file, data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function inject(task, project, scenario) {
    const spec = tasks[task];
    const prefab = path.join(project, spec.files.find(name => name.endsWith('.prefab')));
    const scene = path.join(project, spec.files.find(name => name.endsWith('.scene')));
    // Independent fixture positions for fault injection. The judge resolves paths itself.
    const [targetId, neighborId] = task === 'title' ? [5, 12] : [42, 58];
    const items = JSON.parse(fs.readFileSync(prefab));
    const change = label => {
        assert.equal(label._string, spec.text);
        label._string = 'SALE';
        label._color = { __type__: 'cc.Color', r: 255, g: 189, b: 57, a: 255 };
    };
    if (scenario !== 'wrong-label') change(items[targetId]);
    if (['wrong-label','both-labels'].includes(scenario)) change(items[neighborId]);
    if (scenario === 'wrong-alpha') items[targetId]._color.a = 240;
    if (scenario === 'extra-font-size') items[targetId]._fontSize++;
    if (scenario === 'creator-width') items[40]._contentSize.width = 93.3447265625;
    writeJson(prefab, items);
    if (scenario === 'format-only') fs.appendFileSync(prefab, '\n');
    if (scenario === 'extra-file') fs.writeFileSync(path.join(project, 'assets/side-effect.txt'), 'extra');
    if (scenario === 'extra-temp-file') {
        fs.mkdirSync(path.join(project, 'temp'));
        fs.writeFileSync(path.join(project, 'temp/extra.txt'), 'extra');
    }
    if (scenario === 'removed-missing-script') {
        const rows = JSON.parse(fs.readFileSync(scene));
        rows[23]._components = rows[23]._components.filter(ref => ref.__id__ !== 25);
        writeJson(scene, rows);
    }
    if (scenario === 'changed-meta') {
        const meta = JSON.parse(fs.readFileSync(prefab + '.meta'));
        meta.uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        writeJson(prefab + '.meta', meta);
    }
    if (['broken-link', 'moved-instance', 'renamed-instance', 'lost-override'].includes(scenario)) {
        const rows = JSON.parse(fs.readFileSync(scene));
        const info = rows.find(item => item.asset?.__uuid__ === spec.uuid);
        const instance = rows[info.instance.__id__];
        const overrides = instance.propertyOverrides.map(ref => rows[ref.__id__]);
        if (scenario === 'broken-link') info.asset.__uuid__ = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        if (scenario === 'moved-instance') overrides.find(item => item.propertyPath[0] === '_lpos').value.x += 1;
        if (scenario === 'renamed-instance') overrides.find(item => item.propertyPath[0] === '_name').value += 'Edited';
        if (scenario === 'lost-override') instance.propertyOverrides.pop();
        writeJson(scene, rows);
    }
}

function pairCase(task) {
    const { id, projects } = prepare(task);
    for (const side of ['a', 'b']) {
        assert(recordStage(id, side, 'original').ok);
        inject(task, projects[side], 'correct-manual-edit');
        assert(recordStage(id, side, 'edited').ok);
        assert.throws(() => recordStage(id, side, 'edited'), /already recorded/);
    }
    const summary = compare(id);
    assert(summary.sides.a.passed && summary.sides.b.passed);
    assert.deepEqual(summary.pairedFields, []);
    assert(!JSON.stringify(summary).includes('assets/'));
}

async function engineCase(task) {
    const trial = single(task);
    const spec = tasks[task];
    const root = path.dirname(trial.project);
    const env = { TEMP: root, TMP: root, TMPDIR: root, COCOS_MCP_ENGINE_ROOT: engine };
    for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'SystemDrive']) {
        if (process.env[key]) env[key] = process.env[key];
    }
    const invoke = async (...args) => {
        const { stdout } = await run(process.execPath, [cli, ...args, '--project', trial.project], {
            env, cwd: trial.project, windowsHide: true, encoding: 'utf8', timeout: 60000,
        });
        return JSON.parse(stdout);
    };
    const call = (name, args) => invoke('call', name, JSON.stringify(args));
    const status = async () => {
        const { daemon, editor, headless } = await call('cocos_status', { live: false });
        assert.equal(daemon.projectDir, trial.project);
        assert.equal(editor.state, 'offline');
        assert(headless.available, headless.reason);
        return daemon.pid;
    };
    const stop = async () => {
        await invoke('stop');
        const marker = path.join(trial.project, 'temp/cocos-mcp/daemon.json');
        for (let i = 0; i < 50 && fs.existsSync(marker); i++) await delay(100);
        assert(!fs.existsSync(marker));
    };
    const edit = (string, color, dryRun, extra = []) => call('cocos_edit', {
        target: 'db://' + spec.files.find(file => file.endsWith('.prefab')), backend: 'headless', dryRun,
        ops: [{ op: 'set', component: 'cc.Label', node: spec.target, props: { string, color } }, ...extra],
    });
    try {
        const originalPid = await status();
        const missing = { op: 'set', node: spec.target + '/Absent', props: { active: false } };
        await assert.rejects(edit('SALE', '#ffbd39', false, [missing]), error => JSON.parse(error.stdout).error?.code === 'not_found');
        record(trial, 'cli-invalid-batch', 'original', true);
        assert.equal((await edit('SALE', '#ffbd39', true)).saved, false);
        record(trial, 'cli-dry-run', 'original', true);
        assert.equal((await edit('SALE', '#ffbd39', false)).saved, true);
        await stop();
        assert.notEqual(await status(), originalPid);
        const scene = 'db://' + spec.files.find(file => file.endsWith('.scene'));
        const tree = await call('cocos_query', { kind: 'tree', target: scene });
        assert.equal(tree.nodes.find(n => n.path === 'Canvas/' + spec.instance)?.prefab, spec.uuid);
        record(trial, 'cli-restart', 'edited', true);
        assert.equal((await edit(spec.text, spec.color, false)).saved, true);
        record(trial, 'cli-restored', 'original', true);
    } finally {
        await stop();
    }
}

for (const task of Object.keys(tasks)) {
    pairCase(task);
    const clean = single(task);
    record(clean, 'untouched', 'original', true);
    record(clean, 'false-success', 'edited', false, 'target');
    const variants = {
        'correct-manual-edit': null,
        'wrong-label': 'target', 'both-labels': 'neighbor', 'wrong-alpha': 'target',
        'extra-font-size': 'prefabProperties', 'format-only': 'exactBytes', 'extra-file': 'inventory', 'extra-temp-file': 'inventory',
        'changed-meta': 'prefabUUID', 'broken-link': 'sceneInstance', 'moved-instance': 'overrides',
        'renamed-instance': 'overrides', 'lost-override': 'overrides',
    };
    if (task === 'title') variants['removed-missing-script'] = 'sceneProperties';
    else variants['creator-width'] = 'prefabProperties';
    for (const [scenario, issue] of Object.entries(variants)) {
        const trial = single(task);
        inject(task, trial.project, scenario);
        record(trial, scenario, 'edited', !issue, issue);
    }
}
if (engine) {
    const runs = await Promise.allSettled(Object.keys(tasks).map(engineCase));
    const errors = runs.filter(result => result.status === 'rejected').map(result => result.reason);
    if (errors.length) throw new AggregateError(errors, 'Engine calibration failed');
}
const accepted = results.filter(row => row.observed).length;
const report = {
    capturedAt: new Date().toISOString(), type: 'judge calibration', node: process.version, platform: process.platform,
    clientRuns: 0, withEngine: Boolean(engine), accepted, rejected: results.length - accepted, results,
};
const output = path.join(here, 'runs', `calibration-${randomUUID()}.json`);
freshJson(output, report);
console.log(JSON.stringify({ output: path.relative(process.cwd(), output), withEngine: Boolean(engine),
    checks: results.length, accepted, rejected: report.rejected, clientRuns: 0 }));
