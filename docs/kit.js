'use strict';

const byId = id => document.getElementById(id);
const tasks = {
    scene: {
        doc: 'assets', tools: 'cocos_query  ·  cocos_scene',
        en: ['Scene & assets', 'Which scene uses Board.prefab? Find its node and trace the image it depends on. Read only.',
            'Creator found Canvas/Board in CloudRail.scene, one of 14 nodes. Its Prefab depends on the SpriteFrame of cloud-rail.png.'],
        zh: ['场景与资源', '哪个场景用了 Board.prefab？帮我定位引用它的节点，再查出它依赖的图片。只读。',
            'Creator 读到了 CloudRail.scene 的 14 个节点。Canvas/Board 引用了这个 Prefab，它依赖 cloud-rail.png 的 SpriteFrame。'],
    },
    animation: {
        doc: 'animation', tools: 'cocos_animation  ·  clip_create  /  value_at',
        en: ['Animation', 'In a closed Cloud Rail copy, create a 30 fps clip. Move Camera from x = 0 to 120 in one second with quad_out. Sample frames 0, 15 and 30.',
            'The engine evaluated CameraPan.anim. The project tour saves the midpoint as a static camera position and reads it back in a fresh process.'],
        zh: ['动画', '在关闭的 Cloud Rail 副本里创建 30 帧/秒的动画，让 Camera 在一秒内从 x = 0 横移到 120，使用 quad_out 缓动。读取第 0、15、30 帧。',
            '下方是引擎对 CameraPan.anim 的实际采样结果。工程导览还会把第 15 帧的位置写入场景，重启进程后回读相机坐标。'],
    },
    ui: {
        doc: 'ui', tools: 'cocos_ui  ·  cocos_text  ·  cocos_capture',
        en: ['UI & text', 'Find every NEW badge. Check the Board subtree for text below 16 units and touch targets below 44. Show me the paths before editing.',
            'The search found two source labels and two scene instances. The layout check reported 0 issues across 12 nodes. Compare the game-camera captures above to see the ticket edit.'],
        zh: ['UI 与文案', '找出所有 NEW 角标，检查 Board 下字号小于 16 的文本和小于 44 的触控区域。先列出节点路径，等我确认再修改。',
            '命中了两个源标签和场景里的两处实例路径。布局检查扫描了 12 个节点，报告 0 个问题。上方可以切换游戏相机实拍，核对车票文案的变化。'],
    },
    compile: {
        doc: 'compile', tools: 'cocos_logs  ·  cocos_refresh',
        en: ['Scripts & logs', 'Find the first recent compiler error. Tell me the source file and line. After my fix, refresh that script and verify that compilation ran.',
            'The sample compile log returned 0 errors. On a code project, check compile.ran and compile.ok after refreshing the changed scripts.'],
        zh: ['脚本与编译', '找出最近一次编译的首条报错，给我脚本路径、行号和原文。我修好后，刷新这个脚本，核对编译是否执行并通过。',
            '样例编译日志查询返回 0 条错误。接入有脚本的工程后，刷新改动文件，再核对 compile.ran 和 compile.ok。'],
    },
    preview: {
        doc: 'preview', tools: 'cocos_editor  ·  preview_info  /  preview_open',
        en: ['Preview', 'Check the start scene and unsaved work. Try browser preview and the Game panel separately. Report the first frame you saw and any initialization errors.',
            'The browser rendered Cloud Rail. The Game panel produced initialization logs. Visual confirmation of the Game panel is pending. The capture above comes from the game camera.'],
        zh: ['双端预览', '先核对启动场景和未保存内容。分别跑浏览器预览和编辑器 Game 面板，记录看到的首帧和初始化报错。',
            '浏览器已显示 Cloud Rail。Game 面板已收到播放请求并输出初始化日志，画面待复核。上图来自编辑器的游戏相机。'],
    },
};
const clients = { codex: '.codex/config.toml', claude: '.mcp.json', cursor: '.cursor/mcp.json' };
const clientNames = { codex: 'Codex', claude: 'Claude Code', cursor: 'Cursor' };
const release = byId('zip').href;
const archiveSha256 = 'f1e5b54f0a252f1273ca4655361de5284bed443c8aa5b5fcc0ad2caf45034673';

function setupPrompt() {
    const name = clientNames[client];
    const file = clients[client];
    const config = `node tools/cocos-mcp/cli.js config --client ${client} --project "<project>" --engine "<engine>"`;
    const download = `${release}\n${release}.sha256` + (archiveSha256 ? `\nSHA-256 ${archiveSha256}` : '');
    if (lang === 'zh') {
        return `帮我把 Cocos Creator MCP Kit v0.3.2 接到 ${name} 当前工程。先核对工程根目录、package.json 的 creator.version 为 3.8.8、Node.js 22+ 和本机引擎路径。有多个工程或引擎时先让我选。\n` +
            `下载下面的 ZIP，核对摘要。仅在一致后解压到工程外的固定新目录。\n${download}\n` +
            `在解压目录用实际路径替换占位符。先运行 node tools/cocos-mcp/cli.js doctor --project "<project>" --engine "<engine>"，确认工程和引擎，再运行 ${config}。\n` +
            `只允许在工程内新建 ${file}。若目标缺失，给 config 命令加 --apply。若已有配置，保留原文件，只展示 cocos 条目的合并建议，隐藏其他配置值。编辑器桥、全局设置、信任设置和项目资源由我管理。\n` +
            `告诉我怎样重开 ${name} 并检查 cocos。连通后用 cocos_status 核对工程路径，只读查询场景中的相机节点。`;
    }
    return `Connect Cocos Creator MCP Kit v0.3.2 to this ${name} project. Verify the root, creator.version 3.8.8 in package.json, Node.js 22+ and the local engine. Ask me to choose if you find multiple projects or engines.\n` +
        `Download this ZIP. Only extract it after the hash matches. Use a new permanent folder outside the project.\n${download}\n` +
        `From the extracted folder, substitute the actual paths. Run node tools/cocos-mcp/cli.js doctor --project "<project>" --engine "<engine>" to verify the project and engine. Then run ${config}.\n` +
        `The only permitted project change is creating ${file}. Add --apply to config if the destination is absent. If it exists, keep it intact and show only the proposed cocos entry. Leave the editor bridge, global settings, trust and game assets to me.\n` +
        `Explain how to reopen ${name} and check cocos. Once connected, use cocos_status to confirm the project path and list the camera nodes in a scene. Read only.`;
}

const strings = {
    en: {
        language:'简体中文', start:'Connect', guides:'Workflows', first:'Connect your AI', second:'to Cocos Creator.',
        description:'Use Codex, Claude Code or Cursor to inspect a scene, trace asset references, edit animation tracks and check your game in preview.',
        setup:'Connect your AI ↓', impact:'Trace an asset ↗', zip:'Download ZIP', source:'· Game camera', original:'Before', edited:'After UI edit',
        ask:'What would you ask your agent?', recorded:'Recorded results · Cloud Rail', details:'See MCP calls ↗',
        connectTitle:'Connect your assistant', intro:'Open a trusted project copy in your coding assistant. Choose your client and paste the setup prompt into chat.',
        agentScope:'Check the engine, verify the ZIP and create {file} if missing.',
        showSetup:'Read the setup prompt', copySetup:'Copy setup prompt',
        manual:'Set up from a terminal', manualHint:'Extract the ZIP. Run this command there with your own paths. Omit --apply to print the config for merging.',
        download:'Release & SHA-256', bundle:'MCPB setup',
        clientTips: {
            codex:'Codex loads {file} in trusted projects. Reopen the project and check /mcp in the CLI.',
            claude:'Reopen Claude Code and approve the project server in {file}. Check it with claude mcp get cocos.',
            cursor:'Reopen your workspace. Check that Cursor lists the cocos server from {file} in its MCP settings.',
        },
        online:'Use the live editor', bridgeText:'Install the project bridge for open scenes, UI checks and previews. The local engine handles saved scenes and clips when Creator is closed.',
        bridge:'Install the bridge', rules:'Project instructions', check:'Check the connection',
        checkPrompt:'Run cocos_status with live: true and cocos_editor project_info. Report the project path, Creator version, design resolution and active scene if connected. Read only.',
        tourTitle:'Run the sample project', tourDetail:'Use your engine path. A local MCP client edits a temporary copy, restarts and checks the saved files. The sample runs without an AI account.',
        proof:'Tour results', allTasks:'11 project workflows', reference:'Tool reference', feedback:'Report an issue or suggest a task ↗',
        copy:'Copy prompt', command:'Copy command', copied:'Copied', selected:'Text selected', group:'Game camera captures', taskGroup:'Sample tasks', clientGroup:'AI client',
        image:'Rail pass and gift box marked NEW', resultImage:'Rail pass marked SALE and gift box still marked NEW',
    },
    zh: {
        language:'English', start:'接入', guides:'开发手册', first:'用 AI 编程助手', second:'开发 Cocos 项目',
        description:'用 Codex、Claude Code 或 Cursor 查场景和资源引用、改 UI 和动画、读编译报错，再预览游戏。',
        setup:'接入编程助手 ↓', impact:'在线查资源引用 ↗', zip:'下载 ZIP', source:'· 游戏相机实拍', original:'改前', edited:'UI 改后',
        ask:'把开发任务交给 AI', recorded:'Cloud Rail 工程实测', details:'查看对应的 MCP 调用 ↗',
        connectTitle:'接入编程助手', intro:'用编程助手打开可信工程的副本。选好客户端，把接入指令发给 AI。',
        agentScope:'检查引擎，校验下载包，在缺少 {file} 时新建配置。',
        showSetup:'查看接入指令全文', copySetup:'复制接入指令',
        manual:'用终端手动接入', manualHint:'解压 ZIP，替换工程和引擎路径，在解压目录运行。去掉 --apply 可以打印配置片段供手工合并。',
        download:'发行说明与校验值', bundle:'导入 MCPB',
        clientTips: {
            codex:'Codex 仅在受信任工程加载 {file}。重新打开工程，在 CLI 用 /mcp 查看 cocos。',
            claude:'重开 Claude Code，批准 {file} 中的工程服务。在工程目录用 claude mcp get cocos 核对。',
            cursor:'重开工作区，在 Cursor 的 MCP 设置里检查是否已加载 {file} 中的 cocos 服务。',
        },
        online:'连接编辑器', bridgeText:'操作当前场景、检查 UI 和启动预览时，需要在工程里安装编辑器桥。关闭 Creator 后，可用本机引擎读写已保存的场景和动画片段。',
        bridge:'安装编辑器桥', rules:'给 AI 的工程规则', check:'检查连接',
        checkPrompt:'先调 cocos_status，带上 live: true，再调 cocos_editor 的 project_info。只读核对工程路径、Creator 版本和设计分辨率。编辑器在线时，再告诉我当前打开的场景。',
        tourTitle:'复跑示例工程', tourDetail:'换成本机引擎路径。自带的 MCP 客户端会在临时副本中改场景、生成动画、重启后回读文件。免配 AI 账号。',
        proof:'实测结果', allTasks:'11 个开发任务', reference:'工具清单', feedback:'反馈问题或提交开发场景 ↗',
        copy:'复制提问', command:'复制命令', copied:'已复制', selected:'文字已选中', group:'切换游戏相机实拍', taskGroup:'开发任务', clientGroup:'AI 编程助手',
        image:'车票和礼盒都显示 NEW', resultImage:'车票显示 SALE，礼盒仍显示 NEW',
    },
};

const params = new URLSearchParams(location.search);
const pageLang = document.documentElement.dataset.lang;
const docsRoot = pageLang === 'zh' ? '../' : '';
let lang = ['zh', 'en'].includes(params.get('lang')) ? params.get('lang') : pageLang;
let task = Object.hasOwn(tasks, params.get('task')) ? params.get('task') : 'scene';
let client = Object.hasOwn(clients, params.get('client')) ? params.get('client') : 'codex';
let edited = false;
let frame = 15;
const engine = 'D:/Creator/3.8.8/resources/resources/3d/engine';
const remote = location.protocol === 'https:' || location.protocol === 'http:';

function docs(href) {
    const relative = href.replace(/^\.\.\//, '');
    return remote ? `https://github.com/iceiko/cocos-creator-mcp-kit/blob/v0.3.2/docs/${relative}` : docsRoot + relative;
}
for (const link of document.querySelectorAll('[data-doc]')) link.href = docs(link.getAttribute('href'));

function updateUrl(key, value) {
    if (!remote) return;
    const url = new URL(location.href);
    url.searchParams.set(key, value);
    history.replaceState(null, '', url);
}

function displayTask() {
    const selected = tasks[task];
    byId('prompt').textContent = selected[lang][1];
    resetCopy(document.querySelector('[data-copy="prompt"]'));
    byId('evidence').textContent = selected[lang][2];
    byId('tools').textContent = selected.tools;
    byId('details').href = docs(`workflows.md#${selected.doc}`);
    byId('timeline').hidden = task !== 'animation';
    for (const button of document.querySelectorAll('[data-task]')) {
        const key = button.dataset.task;
        button.textContent = tasks[key][lang][0];
        button.setAttribute('aria-pressed', String(key === task));
    }
}

function displayFrame() {
    for (const button of document.querySelectorAll('[data-frame]')) {
        const key = Number(button.dataset.frame);
        button.textContent = lang === 'zh' ? `第 ${key} 帧` : `Frame ${key}`;
        button.setAttribute('aria-pressed', String(key === frame));
    }
    byId('progress').style.width = `${frame / 30 * 100}%`;
    const samples = { 0: 0, 15: 90, 30: 120 };
    const value = document.createElement('span');
    value.textContent = `Camera.x = ${samples[frame]}`;
    byId('position').replaceChildren(`CameraPan.anim  ·  ${frame}/30  ·  `, value);
}

function displayClient() {
    const text = strings[lang];
    byId('config').textContent = `node tools/cocos-mcp/cli.js config --client ${client} --project "D:/Games/My Project" --engine "${engine}" --apply`;
    byId('configNote').textContent = text.clientTips[client].replace('{file}', clients[client]);
    byId('agentTitle').textContent = lang === 'zh' ? `让 ${clientNames[client]} 帮我接入` : `Set up with ${clientNames[client]}`;
    byId('agentScope').textContent = text.agentScope.replace('{file}', clients[client]);
    byId('setupPrompt').textContent = setupPrompt();
    resetCopy(document.querySelector('[data-copy="setupPrompt"]'));
    resetCopy(document.querySelector('[data-copy="config"]'));
    for (const button of document.querySelectorAll('[data-client]')) {
        button.setAttribute('aria-pressed', String(button.dataset.client === client));
    }
}

function displayImage() {
    const name = edited ? 'after' : 'before';
    byId('original').setAttribute('aria-pressed', String(!edited));
    byId('edited').setAttribute('aria-pressed', String(edited));
    byId('fullCapture').href = `${docsRoot}media/${name}.png`;
    byId('fullCapture').title = lang === 'zh' ? '查看 PNG 原图' : 'Open original PNG';
    byId('capture').src = `${docsRoot}media/${name}-preview.jpg`;
    byId('capture').alt = edited ? strings[lang].resultImage : strings[lang].image;
}

const copyState = new WeakMap();
function resetCopy(button) {
    clearTimeout(copyState.get(button)?.timer);
    copyState.delete(button);
    const field = button.dataset.copy;
    if (field === 'setupPrompt') button.textContent = strings[lang].copySetup;
    else button.textContent = ['prompt', 'checkPrompt'].includes(field) ? strings[lang].copy : strings[lang].command;
}

function render() {
    const text = strings[lang];
    document.documentElement.lang = lang;
    document.title = lang === 'zh' ? '用 AI 编程开发 Cocos Creator 3.8.8 · Cocos Creator MCP Kit' : 'Cocos Creator MCP Kit · Codex, Claude Code & Cursor';
    for (const [key, value] of Object.entries(text)) {
        if (typeof value === 'string' && byId(key)) byId(key).textContent = value;
    }
    byId('switcher').setAttribute('aria-label', text.group);
    byId('choices').setAttribute('aria-label', text.taskGroup);
    byId('clients').setAttribute('aria-label', text.clientGroup);
    const alternate = pageLang === 'zh' ? '../' : 'zh/';
    byId('impact').href = (lang === pageLang ? '' : alternate) + 'impact.html';
    const language = byId('language');
    language.href = (lang === pageLang ? alternate : '') + 'index.html';
    language.hreflang = language.lang = lang === 'zh' ? 'en' : 'zh-Hans';
    byId('tourCommand').textContent = `node scripts/project-tour.js --lang ${lang} --engine "${engine}"`;
    resetCopy(document.querySelector('[data-copy="tourCommand"]'));
    resetCopy(document.querySelector('[data-copy="checkPrompt"]'));
    displayImage();
    displayClient();
    displayTask();
    displayFrame();
}

byId('language').onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    lang = lang === 'zh' ? 'en' : 'zh';
    render();
    updateUrl('lang', lang);
};
byId('original').onclick = () => { edited = false; displayImage(); };
byId('edited').onclick = () => { edited = true; displayImage(); };
for (const button of document.querySelectorAll('[data-client]')) {
    button.onclick = () => {
        client = button.dataset.client;
        displayClient();
        updateUrl('client', client);
    };
}
for (const button of document.querySelectorAll('[data-task]')) {
    button.onclick = () => {
        task = button.dataset.task;
        displayTask();
        updateUrl('task', task);
    };
}
for (const button of document.querySelectorAll('[data-frame]')) {
    button.onclick = () => { frame = Number(button.dataset.frame); displayFrame(); };
}
for (const button of document.querySelectorAll('[data-copy]')) {
    button.onclick = async () => {
        const field = byId(button.dataset.copy);
        resetCopy(button);
        const request = {};
        copyState.set(button, request);
        try {
            await navigator.clipboard.writeText(field.textContent);
            if (copyState.get(button) !== request) return;
            button.textContent = strings[lang].copied;
        } catch {
            if (copyState.get(button) !== request) return;
            if (field.id === 'setupPrompt') byId('setupDetails').open = true;
            getSelection().selectAllChildren(field);
            button.textContent = strings[lang].selected;
        }
        request.timer = setTimeout(() => resetCopy(button), 1600);
    };
}
render();
