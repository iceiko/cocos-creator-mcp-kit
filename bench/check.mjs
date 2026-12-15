#!/usr/bin/env node
// File-level judge for two closed-project tasks. No Cocos or MCP imports.
import assert from 'node:assert/strict';
import { createHash, randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const here = path.dirname(fileURLToPath(import.meta.url));
const runs = path.join(here, 'runs');
const product = path.dirname(here);
export const tasks = {
    title: {
        source: 'tools/cocos-mcp/test/fixtures/headless-project',
        files: ['package.json', 'assets/Title.prefab', 'assets/ui.scene', 'assets/lab.scene', 'assets/made', 'assets/made/Card.prefab'],
        target: 'Title/Badge', neighbor: 'Title/Sub/Badge2', instance: 'Linked',
        text: 'new', color: '#ffffff', uuid: '45f260d3-efae-4e87-ae1e-dc6cbfc441c9',
    },
    cloud: {
        source: 'examples/cloud-rail',
        files: ['package.json', 'settings/v2/packages/project.json', 'assets/Board.prefab', 'assets/CloudRail.scene', 'assets/cloud-rail.png'],
        target: 'Board/Tickets/Badge', neighbor: 'Board/Gifts/Badge', instance: 'Board',
        text: 'NEW', color: '#88eedb', uuid: 'd14c13aa-ce6e-467c-a32f-9ecfd292860d',
    },
};

const sale = { string: 'SALE', color: '#ffbd39' };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sorted = values => [...values].sort();
const metricNames = ['elapsedMs', 'costUsd', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'toolCalls', 'humanInterventions'];
const help = `Run a paired check on two independent copies of one closed project.
  node bench/check.mjs prepare --task cloud|title
  node bench/check.mjs judge --run ID --side a|b --stage original|edited [--metrics JSON]
  node bench/check.mjs compare --run ID

Give each tool only its printed project path. Judge original after planning and
edited immediately after saving. Compare prints a shareable JSON summary.
See bench/README.md for prompts and measurement fields.`;

function setup(task) {
    assert(Object.hasOwn(tasks, task), 'Choose --task title or --task cloud');
    const spec = tasks[task];
    const files = spec.files.flatMap(name => {
        if (!name.startsWith('assets/')) return [name];
        return name === 'assets/made' ? [name + '.meta'] : [name, name + '.meta'];
    });
    return { ...spec, files: sorted(files), prefab: files.find(f => f.endsWith('.prefab')), scene: files.find(f => f.endsWith('.scene')) };
}

function runRoot(id) {
    assert(fs.lstatSync(runs).isDirectory(), 'Use a regular runs directory');
    assert(/^(title|cloud)-[a-zA-Z0-9]{6}$/.test(id), 'Use the run ID printed by prepare');
    const root = path.join(runs, id);
    assert(fs.lstatSync(root).isDirectory(), 'Use a regular run directory');
    return root;
}

function readFile(file) {
    const stat = fs.lstatSync(file);
    assert(stat.isFile() && stat.nlink === 1, 'Expected a regular, unlinked file');
    return fs.readFileSync(file);
}

function inputs(root, spec) {
    const source = path.join(root, spec.source);
    const baseline = new Map();
    for (const name of spec.files) {
        baseline.set(name, readFile(path.join(source, name)));
    }
    return baseline;
}

function fingerprints(files) {
    return Object.fromEntries([...files].map(([name, bytes]) => [name, hash(bytes)]));
}

export function freshJson(file, value) {
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}

export function prepare(task, paired = true) {
    const spec = setup(task);
    const files = inputs(product, spec);
    fs.mkdirSync(runs, { recursive: true, mode: 0o700 });
    assert(fs.lstatSync(runs).isDirectory());
    const id = path.basename(fs.mkdtempSync(path.join(runs, `${task}-`)));
    const root = runRoot(id);
    const order = paired ? (randomInt(2) ? ['a', 'b'] : ['b', 'a']) : ['a'];
    const projects = {};
    for (const side of order) {
        const project = path.join(root, side);
        for (const [name, bytes] of files) {
            const target = path.join(project, name);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, bytes, { flag: 'wx' });
        }
        projects[side] = project;
    }
    freshJson(path.join(root, 'baseline.json'), { id, task, order, baseline: fingerprints(files) });
    return { id, task, order, projects };
}

function projectFiles(project, expectedFiles) {
    // The judge reads only the exact fixture paths. Additional files are named and rejected.
    const names = [];
    function walk(dir, rel) {
        assert(fs.lstatSync(dir).isDirectory(), `Unexpected linked directory at ${rel}`);
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const name = rel + entry.name;
            if (entry.isDirectory() && name === 'temp/cocos-mcp') continue;
            if (entry.isDirectory() && name !== 'temp' && !expectedFiles.some(file => file.startsWith(name + '/'))) {
                names.push(name + '/');
                continue;
            }
            if (entry.isDirectory()) walk(path.join(dir, entry.name), name + '/');
            else {
                assert(entry.isFile(), `Unexpected link or special file at ${name}`);
                names.push(name);
            }
        }
    }
    walk(project, '');
    return sorted(names);
}

function label(items, requested) {
    const [root, ...steps] = requested.split('/');
    let node = items[items[0].data.__id__];
    assert.equal(node._name, root);
    for (const step of steps) {
        const matches = node._children.map(ref => items[ref.__id__]).filter(child => child._name === step);
        assert.equal(matches.length, 1, `Expected a unique ${requested}`);
        node = matches[0];
    }
    const labels = node._components.map(ref => items[ref.__id__]).filter(item => item.__type__ === 'cc.Label');
    assert.equal(labels.length, 1, `Expected one cc.Label on ${requested}`);
    return labels[0];
}

function labelState(item) {
    const { r, g, b, a } = item._color;
    assert([r,g,b,a].every(v => Number.isInteger(v) && v >= 0 && v <= 255), 'Invalid label color');
    const color = '#' + [r, g, b].map(n => n.toString(16).padStart(2, '0')).join('');
    return { string: item._string, color, alpha: a };
}

function linkState(scene, spec) {
    const index = scene.findIndex(o => o.__type__ === 'cc.PrefabInfo' && o.asset?.__uuid__ === spec.uuid);
    assert(index >= 0, `Missing linked ${spec.instance} PrefabInfo`);
    const info = scene[index];
    const root = scene[info.root.__id__];
    const canvas = scene[root._parent.__id__];
    const instance = scene[info.instance.__id__];
    assert.equal(canvas._name, 'Canvas');
    assert.equal(root._prefab.__id__, index);
    assert(canvas._children.some(child => child.__id__ === info.root.__id__));
    assert.equal(info.asset.__expectedType__, 'cc.Prefab');
    assert.equal(instance.__type__, 'cc.PrefabInstance');
    const overrides = instance.propertyOverrides.map(ref => {
        const override = scene[ref.__id__];
        return { path: override.propertyPath, value: override.value, target: scene[override.targetInfo.__id__] };
    });
    return { uuid: info.asset.__uuid__, fileId: instance.fileId, overrides };
}

function metrics(raw) {
    const data = {};
    assert(raw && typeof raw === 'object' && !Array.isArray(raw), 'Expected a measurement object');
    for (const key of Object.keys(raw)) assert(metricNames.includes(key) || key === 'costBasis', 'Unexpected measurement field');
    for (const key of metricNames) {
        const value = raw[key] ?? null;
        assert(value === null || (Number.isFinite(value) && value >= 0), `Invalid ${key}`);
        if (value !== null && key !== 'costUsd') assert(Number.isSafeInteger(value), `Invalid ${key}`);
        data[key] = value;
    }
    const costBasis = raw.costBasis ?? null;
    assert([null, 'billed', 'reported', 'estimate'].includes(costBasis), 'Invalid costBasis');
    assert(data.costUsd === null || costBasis, 'Specify costBasis when supplying costUsd');
    return { ...data, costBasis, missing: metricNames.filter(key => data[key] === null) };
}

export function judge(id, side, stage, measurements = {}) {
    assert(['a', 'b'].includes(side), 'Choose --side a or --side b');
    assert(['original','edited'].includes(stage), 'Choose --stage original or --stage edited');
    const root = runRoot(id);
    const task = id.split('-')[0];
    const spec = setup(task);
    const baseline = inputs(product, spec);
    const pinned = JSON.parse(readFile(path.join(root, 'baseline.json')));
    assert(pinned.id === id && pinned.task === task && pinned.order.includes(side), 'Wrong run or side');
    assert.deepEqual(fingerprints(baseline), pinned.baseline, 'Sample changed after prepare. Prepare a new trial.');
    const expected = new Map(baseline);
    const board = JSON.parse(baseline.get(spec.prefab));
    const badge = label(board, spec.target);
    const initial = { string: spec.text, color: spec.color, alpha: 255 };
    assert.deepEqual(labelState(badge), initial);
    assert.deepEqual(labelState(label(board, spec.neighbor)), initial);
    if (stage === 'edited') {
        badge._string = sale.string;
        Object.assign(badge._color, { r: 255, g: 189, b: 57 });
        expected.set(spec.prefab, Buffer.from(JSON.stringify(board, null, 2)));
    }
    const linked = linkState(JSON.parse(baseline.get(spec.scene)), spec);
    assert.equal(linked.overrides.find(o => o.path[0] === '_name')?.value, spec.instance);
    assert.equal(JSON.parse(baseline.get(spec.prefab + '.meta')).uuid, spec.uuid);
    const project = path.join(root, side);
    const checks = {};
    const diagnostics = [];
    const result = { id, task, side, stage, measurements: metrics(measurements), checks, diagnostics, changed: [], ok: false };
    const test = (name, evaluate) => {
        try {
            checks[name] = Boolean(evaluate());
            if (!checks[name]) diagnostics.push(name);
        } catch {
            checks[name] = false;
            diagnostics.push(name + ' (missing or invalid data)');
        }
    };
    let files;
    test('inventory', () => {
        files = projectFiles(project, spec.files);
        return isDeepStrictEqual(files, spec.files);
    });
    if (!files) return result;
    const actual = new Map();
    test('readableFiles', () => {
        for (const name of spec.files) {
            if (files.includes(name)) actual.set(name, readFile(path.join(project, name)));
        }
        return actual.size === spec.files.length;
    });
    result.changed = sorted(new Set([...spec.files, ...files])).filter(name => !baseline.get(name)?.equals(actual.get(name) || Buffer.alloc(0)));
    result.unexpected = sorted(new Set([...spec.files, ...files])).filter(name => !expected.get(name)?.equals(actual.get(name) || Buffer.alloc(0)));
    result.actualHashes = fingerprints(actual);
    test('exactBytes', () => !result.unexpected.length);
    test('prefabProperties', () => isDeepStrictEqual(board, JSON.parse(actual.get(spec.prefab))));
    test('otherFileBytes', () => !result.unexpected.some(file => file !== spec.prefab));
    test('sceneProperties', () => isDeepStrictEqual(JSON.parse(actual.get(spec.scene)), JSON.parse(baseline.get(spec.scene))));
    test('target', () => {
        result.target = labelState(label(JSON.parse(actual.get(spec.prefab)), spec.target));
        return isDeepStrictEqual(result.target, stage === 'edited' ? { ...sale, alpha: 255 } : initial);
    });
    test('neighbor', () => {
        result.neighbor = labelState(label(JSON.parse(actual.get(spec.prefab)), spec.neighbor));
        return isDeepStrictEqual(result.neighbor, initial);
    });
    test('prefabUUID', () => JSON.parse(actual.get(spec.prefab + '.meta')).uuid === spec.uuid);
    test('sceneInstance', () => {
        result.link = linkState(JSON.parse(actual.get(spec.scene)), spec);
        return result.link.uuid === spec.uuid && result.link.fileId === linked.fileId;
    });
    test('overrides', () => isDeepStrictEqual(result.link?.overrides, linked.overrides));
    result.ok = Object.values(checks).every(Boolean);
    return result;
}

// Each side records its preflight and its edit once. Retries get a fresh pair.
export function record(id, side, stage, measurements) {
    const result = judge(id, side, stage, measurements);
    const root = runRoot(id);
    if (stage === 'edited') {
        assert(fs.existsSync(path.join(root, `${side}-original.json`)), 'Record the original stage before the edit');
    }
    const report = path.join(root, `${side}-${stage}.json`);
    assert(!fs.existsSync(report), 'Stage already recorded. Use prepare for a new pair.');
    freshJson(report, result);
    return { id, side, stage, ok: result.ok, checks: result.checks, report };
}

// Keep paths, unexpected filenames, asset contents and client text out of the public summary.
export function compare(id) {
    const root = runRoot(id);
    const task = id.split('-')[0];
    const baseline = fingerprints(inputs(product, setup(task)));
    const pinned = JSON.parse(readFile(path.join(root, 'baseline.json')));
    assert.deepEqual(pinned.baseline, baseline, 'Sample changed after prepare');
    assert.deepEqual(sorted(pinned.order), ['a', 'b'], 'Expected a paired run');
    const sides = {};
    for (const side of pinned.order) {
        function stageResult(stage) {
            const result = JSON.parse(readFile(path.join(root, `${side}-${stage}.json`)));
            assert(result.id === id && result.side === side && result.stage === stage, 'Mismatched report');
            return result;
        }
        const original = stageResult('original');
        const edited = stageResult('edited');
        const values = Object.fromEntries([...metricNames, 'costBasis'].map(key => [key, edited.measurements[key]]));
        const checks = {};
        for (const name of ['inventory', 'readableFiles', 'exactBytes', 'prefabProperties', 'otherFileBytes',
            'sceneProperties', 'target', 'neighbor', 'prefabUUID', 'sceneInstance', 'overrides']) {
            checks[name] = edited.checks[name] === true;
        }
        sides[side] = { original: original.ok === true, edited: checks, measurements: metrics(values),
            passed: original.ok === true && Object.values(checks).every(Boolean) };
    }
    const a = sides.a.measurements;
    const b = sides.b.measurements;
    const bothPassed = sides.a.passed && sides.b.passed;
    const pairedFields = metricNames.filter(key => bothPassed && a[key] !== null && b[key] !== null
        && (key !== 'costUsd' || a.costBasis === b.costBasis));
    return { task, id, order: pinned.order, baselineSha256: hash(JSON.stringify(baseline)), sides, pairedFields };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const { positionals, values } = parseArgs({
            allowPositionals: true,
            options: {
                task: { type: 'string' }, run: { type: 'string' }, stage: { type: 'string' },
                side: { type: 'string' }, metrics: { type: 'string' }, help: { type: 'boolean' },
            },
        });
        const [action] = positionals;
        if (values.help || !action) console.log(help);
        else if (positionals.length !== 1) throw new Error('Choose one action. See --help');
        else if (action === 'prepare') console.log(JSON.stringify(prepare(values.task), null, 2));
        else if (action === 'judge') {
            if (values.metrics !== undefined) assert(values.stage === 'edited', 'Measure the complete run at --stage edited');
            const result = record(values.run, values.side, values.stage, JSON.parse(values.metrics ?? '{}'));
            console.log(JSON.stringify(result, null, 2));
            if (!result.ok) process.exitCode = 1;
        } else if (action === 'compare') console.log(JSON.stringify(compare(values.run), null, 2));
        else throw new Error('Unknown action. See --help');
    } catch (error) {
        console.error(JSON.stringify({ error: error.message }));
        process.exitCode = 2;
    }
}
