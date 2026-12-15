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
const strings = {
    en: {
        language:'简体中文', start:'Connect', guides:'Workflows', first:'Connect your AI', second:'to Cocos Creator.',
        description:'Use Codex, Claude Code or Cursor to inspect a scene, trace asset references, edit animation tracks and check your game in preview.',
        setup:'Connect your assistant ↓', zip:'Download ZIP', source:'· Game camera', original:'Before', edited:'After UI edit',
        ask:'What would you ask your agent?', recorded:'Recorded results · Cloud Rail', details:'See MCP calls ↗',
        connectTitle:'Connect your assistant', intro:'Unzip the kit. Run the command from the extracted folder with paths to a trusted project and your local engine.',
        download:'Release & SHA-256', bundle:'MCPB setup', configNote:'Creates {file} if missing. If it already differs, omit --apply and merge the printed entry. Reopen the client and approve the cocos server.',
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
        setup:'接入编程助手 ↓', zip:'下载 ZIP', source:'· 游戏相机实拍', original:'改前', edited:'UI 改后',
        ask:'把开发任务交给 AI', recorded:'Cloud Rail 工程实测', details:'查看对应的 MCP 调用 ↗',
        connectTitle:'接入编程助手', intro:'下载 ZIP 并解压。选择你在用的编程助手，把路径换成可信工程和本机引擎目录，在解压目录运行命令。',
        download:'发行说明与校验值', bundle:'导入 MCPB', configNote:'首次创建 {file}。如与已有配置冲突，去掉 --apply，手工合并输出的条目。重开客户端并批准 cocos 服务。',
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
let lang = ['zh', 'en'].includes(params.get('lang')) ? params.get('lang') : navigator.language.startsWith('zh') ? 'zh' : 'en';
let task = Object.hasOwn(tasks, params.get('task')) ? params.get('task') : 'scene';
let client = Object.hasOwn(clients, params.get('client')) ? params.get('client') : 'codex';
let edited = false;
let frame = 15;
const engine = 'D:/Creator/3.8.8/resources/resources/3d/engine';
const remote = location.protocol === 'https:' || location.protocol === 'http:';

function docs(href) {
    return remote ? `https://github.com/iceiko/cocos-creator-mcp-kit/blob/v0.2.0/docs/${href}` : href;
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
    byId('config').textContent = `node tools/cocos-mcp/cli.js config --client ${client} --project "D:/Games/My Project" --engine "${engine}" --apply`;
    byId('configNote').textContent = strings[lang].configNote.replace('{file}', clients[client]);
    resetCopy(document.querySelector('[data-copy="config"]'));
    for (const button of document.querySelectorAll('[data-client]')) {
        button.setAttribute('aria-pressed', String(button.dataset.client === client));
    }
}

function displayImage() {
    byId('original').setAttribute('aria-pressed', String(!edited));
    byId('edited').setAttribute('aria-pressed', String(edited));
    byId('capture').src = `media/${edited ? 'after' : 'before'}.png`;
    byId('capture').alt = edited ? strings[lang].resultImage : strings[lang].image;
}

const copyState = new WeakMap();
function resetCopy(button) {
    clearTimeout(copyState.get(button)?.timer);
    copyState.delete(button);
    button.textContent = ['prompt', 'checkPrompt'].includes(button.dataset.copy) ? strings[lang].copy : strings[lang].command;
}

function render() {
    const text = strings[lang];
    document.documentElement.lang = lang;
    for (const [key, value] of Object.entries(text)) {
        if (key !== 'configNote' && byId(key)) byId(key).textContent = value;
    }
    byId('switcher').setAttribute('aria-label', text.group);
    byId('choices').setAttribute('aria-label', text.taskGroup);
    byId('clients').setAttribute('aria-label', text.clientGroup);
    byId('tourCommand').textContent = `node scripts/project-tour.js --lang ${lang} --engine "${engine}"`;
    resetCopy(document.querySelector('[data-copy="tourCommand"]'));
    resetCopy(document.querySelector('[data-copy="checkPrompt"]'));
    displayImage();
    displayClient();
    displayTask();
    displayFrame();
}

byId('language').onclick = () => {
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
            getSelection().selectAllChildren(field);
            button.textContent = strings[lang].selected;
        }
        request.timer = setTimeout(() => resetCopy(button), 1600);
    };
}
render();
