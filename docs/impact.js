'use strict';

const el = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const localizedPage = /(^|\/)zh\/impact\.html$/.test(location.pathname);
let lang = ['zh', 'en'].includes(params.get('lang')) ? params.get('lang') : localizedPage ? 'zh' : navigator.language.startsWith('zh') ? 'zh' : 'en';
const t = (en, zh) => lang === 'zh' ? zh : en;
const { createIndex, accepts } = globalThis.CocosAssetImpact;
let index;
let paths = [];
let selected = '';
let sample = true;
let progress = '';
let loadId = 0;
let copyId = 0;
let copyTimer;
let selectionError = '';

function selectionMessage() {
    if (selectionError === 'project') return t('You selected the project folder. Open its assets folder and try again.', '选择的是 Cocos 工程目录，请进入它的 assets 目录后重试。');
    if (selectionError === 'subfolder') return t('You selected a subfolder. Go back and choose the project’s assets folder.', '选择的是 assets 子目录，请返回并选择工程下的 assets 目录。');
    return '';
}

function tag(name, value, className) {
    const node = document.createElement(name);
    if (value) node.textContent = value;
    if (className) node.className = className;
    return node;
}

function controls() {
    document.documentElement.lang = lang;
    document.title = t('Asset references', '资源引用查询') + ' · Cocos Creator MCP Kit';
    el('title').textContent = t('Where is this asset used?', '改了这张图，哪些场景要测？');
    el('explain').textContent = t('Trace references in saved Creator 3.8.8 scenes, Prefabs, animations and materials.',
        '查找 Creator 3.8.8 已保存的场景、预制体、动画和材质中的引用。');
    el('choose').textContent = t('Choose assets folder', '选择 assets 目录');
    el('local').textContent = t('Files stay in this tab. The scan runs locally.', '文件只在当前浏览器标签页内处理。');
    el('language').textContent = t('简体中文', 'English');
    el('sample').textContent = t('Cloud Rail sample', 'Cloud Rail 样例');
    el('searchLabel').textContent = t('Project assets', '工程资源');
    el('search').placeholder = t('Filter by filename or path', '输入文件名或路径');
    el('ask').textContent = t('Check in your project', '让 AI 复查');
    el('skill').textContent = t('Install the AI skill ↗', '安装 AI 技能 ↗');
    el('skill').href = location.protocol === 'file:' && localizedPage ? '../workflows.md#skill' : location.protocol === 'file:' ? 'workflows.md#skill' : 'https://github.com/iceiko/cocos-creator-mcp-kit/blob/v0.3.1/docs/workflows.md#skill';
    el('home').href = localizedPage ? '../zh/' : `index.html?lang=${lang}`;
    for (const id of ['connect', 'back']) {
        el(id).href = localizedPage ? '../zh/#connect' : `index.html?lang=${lang}#connect`;
        el(id).textContent = t('Connect your assistant', '接入编程助手');
    }
    const languageLink = el('languageLink');
    if (languageLink) {
        languageLink.href = localizedPage ? '../impact.html' : 'zh/impact.html';
        languageLink.textContent = lang === 'zh' ? 'English' : '简体中文';
    }
}

function updateStatus() {
    el('sample').setAttribute('aria-pressed', String(sample && !progress));
    el('status').setAttribute('role', 'status');
    if (selectionError) {
        el('status').setAttribute('role', 'alert');
        el('status').textContent = selectionMessage();
    } else if (progress) el('status').textContent = t('Reading files ', '正在读取文件 ') + progress;
    else if (!paths.length) {
        el('status').setAttribute('role', 'alert');
        el('status').textContent = t('Choose the assets directory containing Creator .meta files.', '请选择含有 Creator .meta 文件的 assets 目录。');
    } else {
        const source = sample ? t('Cloud Rail sample', 'Cloud Rail 样例') : t('Local folder', '本地目录');
        el('status').textContent = source + ' · ' + t(`${paths.length} assets`, `${paths.length} 项资源`);
    }
}

function drawAssets() {
    const filter = el('search').value.toLowerCase().trim();
    const matches = paths.filter(path => path.toLowerCase().includes(filter));
    const active = matches.indexOf(selected);
    if (active < 0) selected = matches[0] || '';
    const visible = matches.slice(0, 100);
    if (active >= visible.length) visible[visible.length - 1] = selected;
    const buttons = visible.map(path => {
        const i = path.lastIndexOf('/');
        const button = tag('button', path.slice(i + 1));
        button.type = 'button';
        button.title = path;
        button.setAttribute('aria-pressed', String(path === selected));
        button.append(tag('small', path.slice(0, i + 1)));
        button.onclick = () => {
            selected = path;
            for (const other of el('assets').children) other.setAttribute('aria-pressed', String(other === button));
            drawTrace();
        };
        return button;
    });
    const list = el('assets');
    list.replaceChildren(...buttons);
    const chosen = list.querySelector('[aria-pressed=true]');
    if (chosen) {
        const viewport = list.getBoundingClientRect();
        const rect = chosen.getBoundingClientRect();
        list.scrollLeft += rect.left - viewport.left - (viewport.width - rect.width) / 2;
        list.scrollTop += rect.top - viewport.top - (viewport.height - rect.height) / 2;
    }
    el('more').textContent = matches.length > 100 ? t(`Showing 100 of ${matches.length}. Refine your search.`, `共 ${matches.length} 个结果。显示其中 100 个，可缩小搜索范围。`) : '';
    drawTrace();
}

function route(chain, direct) {
    const row = tag('div', '', 'route');
    row.append(tag('div', direct ? t('Direct', '直接引用') : t('Indirect', '间接引用'), 'route-label'));
    const steps = tag('div', '', 'chain');
    for (const edge of chain) {
        const block = tag('div', '', 'hop');
        block.dataset.kind = edge.path.endsWith('.scene') ? 'scene' : 'asset';
        block.append(tag('b', edge.path));
        const at = edge.node || t(`Object #${edge.index}`, `对象 #${edge.index}`);
        block.append(tag('code', [at, [edge.component, edge.field].filter(Boolean).join('.')].join('  →  ')));
        const flags = [edge.type, edge.relative && t('Relative path', '相对路径'), edge.override && t('Check instance overrides', '复查实例覆盖')];
        if (flags.some(Boolean)) block.append(tag('small', flags.filter(Boolean).join(' · ')));
        steps.append(block);
    }
    row.append(steps);
    return row;
}

function warnings(report) {
    const messages = report.warnings || [];
    if (report.truncated) el('warnings').append(tag('p', t('Partial results. Review with the CLI for more paths.', '结果已截断。用 CLI 查看更多路径。'), 'important'));
    if (report.ok) el('warnings').append(tag('p', t('Review dynamic loads and unsaved edits separately before removing an asset.', '删除资源前，还要复核代码动态加载和编辑器内未保存的改动。')));
    const issues = messages.filter(w => w.code !== 'dynamic' && w.code !== 'overrides');
    if (!issues.length) return;
    const details = tag('details');
    details.open = true;
    details.append(tag('summary', t('Incomplete scan · check files', '扫描有缺项，查看文件')));
    for (const issue of issues) details.append(tag('p', [issue.path, issue.message].filter(Boolean).join(' · ')));
    el('warnings').append(details);
}

function resetCopy() {
    clearTimeout(copyTimer);
    ++copyId;
    el('copy').textContent = t('Copy prompt', '复制提问');
}

function drawTrace() {
    resetCopy();
    el('warnings').replaceChildren();
    el('results').replaceChildren();
    el('target').textContent = selected;
    el('counts').textContent = '';
    el('prompt').textContent = '';
    el('handoff').hidden = true;
    if (progress) return;
    const trace = index.trace(selected, { limit: 100, maxDepth: 8 });
    if (!selected || !trace.ok) {
        el('results').textContent = selected ? trace.error : selectionMessage() || t('No matching assets.', '找不到匹配的资源。');
        if (selected || !paths.length) warnings(trace);
        return;
    }
    const { direct, indirect } = trace;
    el('counts').textContent = t(`${direct.length} direct · ${indirect.length} indirect`, `${direct.length} 处直接引用 · ${indirect.length} 条间接路径`);
    const rows = [...direct.map(hit => route([hit], true)), ...indirect.map(hit => route(hit.chain, false))];
    if (rows.length) el('results').replaceChildren(...rows);
    else el('results').textContent = t('No saved UUID references found in the scanned files.', '在已扫描文件中找到 0 条已保存的 UUID 引用。');
    el('results').scrollTop = 0;
    warnings(trace);
    el('handoff').hidden = false;
    // Serialize the path as data. The user can review the exact text before copying it.
    const path = JSON.stringify(selected);
    el('prompt').textContent = t(
        `Use cocos-asset-impact or cocos_scene asset_impact to trace this asset path ${path}. List the scenes to retest, node paths and fields. Check overrides and dynamic loading. Read only.`,
        `用 cocos-asset-impact 技能或 cocos_scene 的 asset_impact，追踪资源路径 ${path} 的引用。列出需要回归的场景、节点路径和组件字段，复核实例覆盖和动态加载。只读。`);
}

function display(next, isSample) {
    index = next;
    sample = isSample;
    selectionError = '';
    progress = '';
    paths = index.list();
    selected = sample ? 'assets/cloud-rail.png' : paths[0] || '';
    el('search').value = '';
    el('search').disabled = false;
    updateStatus();
    drawAssets();
}

function showSample() {
    ++loadId;
    const next = createIndex();
    for (const [path, data] of globalThis.cloudRailFiles) next.add(path, data);
    display(next, true);
}

async function readFolder(files) {
    const token = ++loadId;
    const next = createIndex();
    const names = files.map(file => file.webkitRelativePath || file.name);
    const roots = new Set(names.map(name => name.split('/')[0]).filter(Boolean));
    const root = [...roots][0] || '';
    const projectRoot = names.some(name => /(^|\/)package\.json$/.test(name)) &&
        names.some(name => /(^|\/)assets\//.test(name));
    const assetsRoot = roots.size === 1 && root === 'assets' && names.some(name => name.startsWith('assets/'));
    if (projectRoot) {
        showInvalid('project');
        return;
    }
    if (!assetsRoot) {
        showInvalid('subfolder');
        return;
    }
    const inputs = files.filter(file => file.webkitRelativePath.startsWith('assets/') && accepts(file.webkitRelativePath));
    paths = [];
    progress = `0 / ${inputs.length}`;
    el('search').disabled = true;
    updateStatus();
    drawAssets();
    for (let i = 0; i < inputs.length; i += 8) {
        const group = inputs.slice(i, i + 8);
        const reads = await Promise.allSettled(group.map(async file => {
            if (file.size > 32 * 1024 * 1024) throw Error('File exceeds 32 MiB');
            return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
        }));
        if (token !== loadId) return;
        for (const [n, result] of reads.entries()) {
            const file = group[n].webkitRelativePath;
            if (result.status === 'fulfilled') next.add(file, result.value);
            else next.warn(file, 'Check file permissions, UTF-8 encoding and the 32 MiB file limit.');
        }
        progress = `${i + group.length} / ${inputs.length}`;
        updateStatus();
    }
    display(next, false);
}

function showInvalid(kind) {
    index = createIndex();
    sample = false;
    progress = '';
    paths = [];
    selected = '';
    selectionError = kind;
    el('search').value = '';
    el('search').disabled = false;
    updateStatus();
    drawAssets();
}

el('copy').onclick = async () => {
    resetCopy();
    const token = copyId;
    try {
        await navigator.clipboard.writeText(el('prompt').textContent);
        if (token !== copyId) return;
        el('copy').textContent = t('Copied', '已复制');
    } catch {
        if (token !== copyId) return;
        getSelection().selectAllChildren(el('prompt'));
        el('copy').textContent = t('Text selected', '已选中');
    }
    copyTimer = setTimeout(resetCopy, 1600);
};
el('language').onclick = () => {
    lang = lang === 'zh' ? 'en' : 'zh';
    if (location.protocol !== 'file:') history.replaceState(null, '', `?lang=${lang}`);
    controls();
    updateStatus();
    drawTrace();
};
el('search').oninput = drawAssets;
el('sample').onclick = showSample;
el('choose').onclick = () => el('folder').click();
el('folder').onchange = () => {
    const files = Array.from(el('folder').files);
    el('folder').value = '';
    if (files.length) readFolder(files);
};
controls();
showSample();
