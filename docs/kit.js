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
        doc: 'verify', tools: 'cocos_status  ·  cocos_edit  ·  cocos_query',
        en: ['UI & text', 'Use cocos_status to verify my closed Cloud Rail copy and headless.available. Dry-run SALE #ffbd39 on the ticket badge in Board.prefab only. Show the diff and sourceSha256. Wait for my approval to save with that hash as expectedSha256. Read both badges’ text and color in the Prefab and CloudRail.scene. Preserve overrides and stop on mismatch. Restore only on request with a fresh dry run and hash.',
            'The ticket read SALE in gold and the gift read NEW in mint in both files. A test with a text override caught a gold NEW in the scene.'],
        zh: ['UI 与文案', '用 cocos_status 核对已关闭的 Cloud Rail 副本和 headless.available。只试改 Board.prefab 的车票角标为 SALE #ffbd39。展示差异和 sourceSha256，等我确认后用该哈希作为 expectedSha256 保存。分别回读 Prefab 和 CloudRail.scene 中车票、礼盒的文案和颜色。保留实例覆盖，遇到差异就停下报告。我要求复原时，重新试跑并用新哈希保存。',
            '样例的源文件和场景里，车票都显示金色 SALE，礼盒都显示薄荷绿 NEW。给实例加上文案覆盖后，回读发现了场景里的金色 NEW。'],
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
            'Both previews showed NEW on the ticket and gift. In Creator 3.8.8, PREVIEW was true in the browser and false in the Game panel.'],
        zh: ['双端预览', '先核对启动场景和未保存内容。分别跑浏览器预览和编辑器 Game 面板，记录看到的首帧和初始化报错。',
            '两个预览里，车票和礼盒都显示 NEW。Creator 3.8.8 的 PREVIEW 在浏览器中为 true，在 Game 面板中为 false。'],
    },
};
const clients = { codex: '.codex/config.toml', claude: '.mcp.json', cursor: '.cursor/mcp.json' };
const clientNames = { codex: 'Codex', claude: 'Claude Code', cursor: 'Cursor' };
const release = byId('zip').href;
const archiveSha256 = '6b00e146edbf3d6b01fe6399ca63eaffedebc876b51512769f0855986543e8c7';

function setupPrompt() {
    const name = clientNames[client];
    const file = clients[client];
    const doctor = 'node tools/cocos-mcp/cli.js doctor --project "<project>" --local';
    const config = `node tools/cocos-mcp/cli.js config --client ${client} --project "<project>"`;
    const download = `${release}\n${release}.sha256` + (archiveSha256 ? `\nSHA-256 ${archiveSha256}` : '');
    if (lang === 'zh') {
        return `帮我把 Cocos Creator MCP Kit v0.5.1 接到 ${name} 当前工程。先核对工程根目录、package.json 的 creator.version 为 3.8.8 和 Node.js 22+。有多个工程时先让我选。\n` +
            `下载下面的 ZIP，核对摘要。仅在一致后解压到工程外的固定新目录。\n${download}\n` +
            `在解压目录用实际路径替换 <project>。先运行 ${doctor}，核对工程名和路径。通过后运行 ${config}。\n` +
            `接入时只允许在工程内新建 ${file}。目标缺失时给 config 加 --apply。已有配置时保留原文件，只展示 cocos 条目的合并建议，隐藏其他配置值。编辑器桥、全局设置、信任设置和项目资源由我管理。\n` +
            `告诉我怎样重开 ${name} 并检查 cocos。附上这段提问供我重开后使用。${strings.zh.checkPrompt}`;
    }
    return `Connect Cocos Creator MCP Kit v0.5.1 to this ${name} project. Verify the root, creator.version 3.8.8 in package.json and Node.js 22+. Ask me to choose if you find multiple projects.\n` +
        `Download this ZIP. Only extract it after the hash matches. Use a new permanent folder outside the project.\n${download}\n` +
        `From the extracted folder, replace <project> with the actual path. Run ${doctor} and verify the project name and path. On success run ${config}.\n` +
        `During setup, the only permitted project change is creating ${file}. Add --apply to config if the destination is absent. If it exists, keep it intact and show only the proposed cocos entry. Leave the editor bridge, global settings, trust and game assets to me.\n` +
        `Explain how to reopen ${name} and check cocos. Give me this prompt to use after reopening. ${strings.en.checkPrompt}`;
}

const strings = {
    en: {
        language:'简体中文', start:'Connect', guides:'Workflows', first:'Connect your AI', second:'to Cocos Creator.',
        description:'Use Codex, Claude Code or Cursor to trace assets, edit UI and animations, check compile errors and preview your game.',
        trial:'After changing this background, which scene and node should you retest?',
        trialNote:'Try it with Node.js 22+ and your assistant. Creator can stay closed.',
        heroSample:'Try MCP on a sample ↓', setup:'Connect my project ↓', impact:'Look up a sprite ↗', zip:'Download ZIP',
        source:'· Game camera', original:'Before', edited:'After UI edit',
        ask:'What would you ask your agent?', recorded:'Recorded results · Cloud Rail', details:'See MCP calls ↗',
        connectTitle:'Connect your assistant', intro:'Choose your assistant. Run the command from a trusted Creator project root, next to package.json. Check the project name and design resolution in the result.',
        requirements:'Node.js 22+ · Creator 3.8.8', trySample:'Try MCP on Cloud Rail →', ownProject:'Connect my project →',
        sampleZip:'Download sample ZIP', sampleRun:'Run in the extracted folder',
        revealAnswer:'Check the answer', sampleHelp:'Report a snag on GitHub (public) ↗',
        sampleEvidence:'Board.prefab uses the image in cc.Sprite._spriteFrame. Retest Canvas/Board in CloudRail.scene.',
        invitation:'In the public Cocos Creator 3.8.8 sample, which scene and node should we retest after replacing cloud-rail.png? Try it with {client} and Node.js 22+. Creator can stay closed.',
        copyTask:'Copy task for a teammate',
        sample: {
            connectTitle:'Try MCP on Cloud Rail', requirements:'Node.js 22+ · Your AI assistant',
            intro:'Find the scene that uses a background image. Extract the ZIP to a new folder and keep it there. You can leave Creator closed.',
            quickNote:'Run beside tools/ and examples/. This creates {file} inside the sample. Check for created or unchanged.',
            clientTips: {
                codex:'Run cd examples/cloud-rail and open Codex there. In the trusted sample, check {file} and enter /mcp to find cocos.',
                claude:'Run cd examples/cloud-rail, then claude mcp get cocos. For Pending approval, review {file} and approve cocos in Claude Code. Check again for Connected.',
                cursor:'Open examples/cloud-rail in Cursor and review {file} in MCP settings. In a terminal, run cd examples/cloud-rail and agent mcp list. For needs approval, enable cocos and check for ready.',
            },
            check:'Ask your assistant', expected:'Once cocos connects, paste this prompt. Check the answer against the saved files. Logs go to temp/cocos-mcp/ in the sample.',
            checkPrompt:'Read only. Call cocos_status {"live":false}. Stop unless daemon.projectDir matches the open sample. Call cocos_editor {"op":"project_info"} for the name, Creator version and design resolution. Use cocos_scene {"op":"asset_impact","params":{"asset":"assets/cloud-rail.png"}}. Which scene and node should I retest? Cite the Prefab and component field from the tool result.',
        },
        quickNote:'This runs the GitHub release with npx, installs under ~/.cocos-creator-mcp-kit/ and creates {file} if missing. Omit --apply to preview.',
        agentScope:'Verify the ZIP and project, then create {file} if missing.',
        showSetup:'Read the setup prompt', copySetup:'Copy setup prompt',
        manual:'Use an extracted ZIP', manualHint:'Keep the extracted ZIP in a permanent folder. Run this command there with your project path. Omit --apply to preview the entry.',
        download:'Release & SHA-256', bundle:'MCPB setup',
        clientTips: {
            codex:'Reopen the trusted project in Codex. Enter /mcp in the CLI and look for cocos. If it’s missing, check the project folder and {file}.',
            claude:'Run claude mcp get cocos in the project folder. If you see Pending approval, check the paths in {file}, reopen Claude Code and approve cocos. Run the check again for Connected.',
            cursor:'Check the cocos entry in {file} and reopen Cursor’s MCP settings. In Cursor CLI, needs approval means you need to review and enable cocos. Run agent mcp list again and look for ready.',
        },
        openEditor:'Connect the open editor ↓', onlineTitle:'Connect the open editor',
        bridgeText:'Use the bridge for open scenes, UI checks and previews. Saved references work locally.',
        bridgePreview:'Preview files from your project root.',
        bridgeApply:'Check the path. Rerun with --apply. Reopen the project in Creator and enable Cocos Creator MCP Bridge in Extension Manager.',
        liveCheck:'Which scene is open?', liveHint:'Compare the reply with the active tab in Creator.',
        livePrompt:'Read only. Call cocos_status {"live":true}. Stop unless daemon.projectDir matches this project and editor.state is online. Report assetDbReady, sceneReady, scene name and dirty. Mark missing fields as unknown.',
        bridge:'Use the ZIP', engineSetup:'Set up the engine', rules:'Project instructions', check:'Ask after reopening',
        expected:'Check the folder and creator.version in package.json. The server supports writes and keeps logs in temp/cocos-mcp/.',
        checkPrompt:'Read only. Call cocos_status {"live":false} and verify daemon.projectDir matches the open project. Stop on a mismatch. Call cocos_editor {"op":"project_info"}. Report the path, project name, Creator version and design resolution. Mark missing values as unknown.',
        tourTitle:'Run the sample project', tourDetail:'Use your engine path. A local MCP client edits a temporary copy, restarts and checks the saved files. The sample runs without an AI account.',
        proof:'Tour results', allTasks:'11 project workflows', reference:'Tool reference', feedback:'Report an issue or suggest a task ↗',
        copy:'Copy prompt', command:'Copy command', copied:'Copied', selected:'Text selected', group:'Game camera captures', taskGroup:'Sample tasks', clientGroup:'AI client',
        image:'Rail pass and gift box marked NEW', resultImage:'Rail pass marked SALE and gift box still marked NEW',
    },
    zh: {
        language:'English', start:'接入', guides:'开发手册', first:'用 AI 编程助手', second:'开发 Cocos 项目',
        description:'用 Codex、Claude Code 或 Cursor 查资源引用、改 UI 和动画、排查编译错误，跑浏览器和编辑器预览。',
        trial:'换掉这张背景图，要回归哪个场景和节点？',
        trialNote:'用 Node.js 22+ 和你的编程助手试一次。Creator 可以关着。',
        heroSample:'用公开样例试 MCP ↓', setup:'接入自己的工程 ↓', impact:'免安装查图 ↗', zip:'下载 ZIP',
        source:'· 游戏相机实拍', original:'改前', edited:'UI 改后',
        ask:'把开发任务交给 AI', recorded:'Cloud Rail 工程实测', details:'查看对应的 MCP 调用 ↗',
        connectTitle:'接入编程助手', intro:'选好编程助手，在可信的 Creator 工程根目录运行命令，和 package.json 同级。用返回的工程名和设计分辨率核对工程。',
        requirements:'Node.js 22+ · Creator 3.8.8', trySample:'先用公开样例试一次 MCP →', ownProject:'接入自己的工程 →',
        sampleZip:'下载样例 ZIP', sampleRun:'在解压根目录运行',
        revealAnswer:'展开核对答案', sampleHelp:'在 GitHub 公开反馈卡点 ↗',
        sampleEvidence:'Board.prefab 的 cc.Sprite._spriteFrame 引用了这张图。要回归的是 CloudRail.scene 中的 Canvas/Board。',
        invitation:'在这个 Cocos Creator 3.8.8 公开样例里，换掉 cloud-rail.png 后要回归哪个场景和节点？用 {client} 和 Node.js 22+ 试一次，Creator 可以关着。',
        copyTask:'复制试用题给同事',
        sample: {
            connectTitle:'用 Cloud Rail 试一次 MCP', requirements:'Node.js 22+ · 你的 AI 编程助手',
            intro:'让助手找出游戏背景图用在哪个场景。把 ZIP 解压到新目录，保留这个目录。查询时 Creator 可以保持关闭。',
            quickNote:'在含 tools/ 和 examples/ 的目录执行。命令在样例内创建 {file}。成功时返回 created 或 unchanged。',
            clientTips: {
                codex:'执行 cd examples/cloud-rail，在该目录打开 Codex。核对 {file} 并确认信任该样例，在 CLI 输入 /mcp 查看 cocos。',
                claude:'执行 cd examples/cloud-rail，再运行 claude mcp get cocos。若显示 Pending approval，核对 {file}，打开 Claude Code 并批准 cocos。再查应显示 Connected。',
                cursor:'用 Cursor 打开 examples/cloud-rail，核对 {file} 和 MCP 设置。终端用户执行 cd examples/cloud-rail，再运行 agent mcp list。若显示 needs approval，启用 cocos 后复查 ready。',
            },
            check:'向助手提问', expected:'连上 cocos 后发出这条提问，对照已保存的文件核对回答。日志保存在样例的 temp/cocos-mcp/。',
            checkPrompt:'只读。先调 cocos_status {"live":false}，核对 daemon.projectDir 与当前打开的样例目录，路径不符就停下。调 cocos_editor {"op":"project_info"} 查询工程名、Creator 版本和设计分辨率。再调 cocos_scene {"op":"asset_impact","params":{"asset":"assets/cloud-rail.png"}}。换图后要回归哪个场景、哪个节点？请从工具结果指出对应的预制体和组件字段。',
        },
        quickNote:'npx 会运行 GitHub 发行包，安装到 ~/.cocos-creator-mcp-kit/，缺少 {file} 时新建。去掉 --apply 可预览。',
        agentScope:'校验下载包、核对工程，缺少 {file} 时创建配置。',
        showSetup:'查看接入指令全文', copySetup:'复制接入指令',
        manual:'使用已解压的 ZIP', manualHint:'把 ZIP 解压到固定位置。替换工程路径，在解压目录运行。去掉 --apply 可预览配置。',
        download:'发行说明与校验值', bundle:'导入 MCPB',
        clientTips: {
            codex:'用 Codex 重开受信任的工程，在 CLI 输入 /mcp 查看 cocos。找不到时，核对工程目录和 {file}。',
            claude:'在工程目录运行 claude mcp get cocos。若显示 Pending approval，核对 {file} 中的路径，重开 Claude Code 并批准 cocos。再查一次，应显示 Connected。',
            cursor:'核对 {file} 中的 cocos，重开工作区并查看 Cursor 的 MCP 设置。Cursor CLI 显示 needs approval 时，核对路径并启用 cocos。再运行 agent mcp list，应显示 ready。',
        },
        openEditor:'连接打开的编辑器 ↓', onlineTitle:'连接打开的编辑器',
        bridgeText:'查看打开的场景、检查 UI 和预览需要编辑器桥。查已保存的资源引用只需本地 MCP。',
        bridgePreview:'在工程根目录预览扩展文件清单。',
        bridgeApply:'核对目标路径，加 --apply 再运行一次。在 Creator 重开工程，到扩展管理器启用 Cocos Creator MCP Bridge。',
        liveCheck:'现在打开的是哪个场景？', liveHint:'对照 Creator 的场景标签和未保存标记。',
        livePrompt:'只读。调 cocos_status {"live":true}。确认 daemon.projectDir 指向当前工程、editor.state 为 online，否则停下。报告 assetDbReady、sceneReady、场景名和未保存状态 dirty。缺失项标为未知。',
        bridge:'使用 ZIP 安装', engineSetup:'配置本机引擎', rules:'给 AI 的工程规则', check:'重开客户端后这样问',
        expected:'对照工程目录和 package.json 核对结果。MCP 支持写入，运行日志保存在 temp/cocos-mcp/。',
        checkPrompt:'只读。先调 cocos_status {"live":false}，核对 daemon.projectDir 与当前工程目录是否一致。路径不符就停下。一致时调 cocos_editor {"op":"project_info"}，告诉我工程路径、名称、Creator 版本和设计分辨率。缺失项标为未知。',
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
// A previously cached homepage can load the latest script during a Pages deployment.
const canTrySample = Boolean(byId('trySample') && byId('ownProject') && byId('sampleZip'));
let sample = canTrySample && params.get('project') === 'sample';
let edited = false;
let frame = 15;
const engine = 'D:/Creator/3.8.8/resources/resources/3d/engine';
const remote = location.protocol === 'https:' || location.protocol === 'http:';

function docs(href) {
    const relative = href.replace(/^\.\.\//, '');
    return remote ? `https://github.com/iceiko/cocos-creator-mcp-kit/blob/v0.5.1/docs/${relative}` : docsRoot + relative;
}
for (const link of document.querySelectorAll('[data-doc]')) link.href = docs(link.getAttribute('href'));

function updateUrl(key, value) {
    if (!remote) return;
    const url = new URL(location.href);
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
    if (key === 'project') url.hash = 'connect';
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
    byId('previewGuide').hidden = task !== 'preview';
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

function displayCommand() {
    const command = byId('quickCommand');
    if (!sample) {
        const archive = 'https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/kit.tgz';
        command.textContent = `npx --yes --ignore-scripts ${archive} connect --client ${client} --apply`;
        return;
    }
    // Keep flags and paths intact on narrow screens. Copy uses the literal spaces between spans.
    const words = ['node', 'tools/cocos-mcp/cli.js', 'config', '--client', client, '--project', 'examples/cloud-rail', '--apply'];
    command.replaceChildren();
    for (const word of words) {
        const token = document.createElement('span');
        token.textContent = word;
        if (command.childNodes.length) command.append(' ');
        command.append(token);
    }
}

function displayClient() {
    const text = strings[lang];
    const instructions = sample ? text.sample : text;
    displayCommand();
    byId('quickNote').textContent = instructions.quickNote.replace('{file}', clients[client]);
    resetCopy(document.querySelector('[data-copy="quickCommand"]'));
    byId('config').textContent = `node tools/cocos-mcp/cli.js config --client ${client} --project "D:/Games/My Project" --apply`;
    byId('configNote').textContent = instructions.clientTips[client].replace('{file}', clients[client]);
    const alternate = pageLang === 'zh' ? '../' : 'zh/';
    const otherHome = (lang === pageLang ? alternate : '') + 'index.html';
    const sampleQuery = `?project=sample&client=${client}#connect`;
    byId('language').href = sample ? otherHome + sampleQuery : otherHome;
    if (byId('heroSample')) {
        const home = lang === pageLang ? '' : alternate + 'index.html';
        byId('heroSample').href = home + sampleQuery;
        byId('setup').href = sample ? `${home}?client=${client}#connect` : '#connect';
        // Share only the public sample, even from a local ZIP or a URL with extra parameters.
        const publicHome = 'https://iceiko.github.io/cocos-creator-mcp-kit/' + (lang === 'zh' ? 'zh/' : '');
        byId('shareTask').textContent = `${text.invitation.replace('{client}', clientNames[client])}\n${publicHome}${sampleQuery}`;
        resetCopy(document.querySelector('[data-copy="shareTask"]'));
        byId('sampleShare').hidden = false;
    }
    byId('agentTitle').textContent = lang === 'zh' ? `也可以让 ${clientNames[client]} 帮你接入` : `Or ask ${clientNames[client]} to set it up`;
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
    else if (field === 'shareTask') button.textContent = strings[lang].copyTask;
    else button.textContent = ['prompt', 'checkPrompt', 'livePrompt'].includes(field) ? strings[lang].copy : strings[lang].command;
}

function render() {
    const text = strings[lang];
    document.documentElement.lang = lang;
    document.title = lang === 'zh' ? '用 AI 编程开发 Cocos Creator 3.8.8 · Cocos Creator MCP Kit' : 'Cocos Creator MCP Kit · Codex, Claude Code & Cursor';
    for (const [key, value] of Object.entries(sample ? { ...text, ...text.sample } : text)) {
        if (typeof value === 'string' && byId(key)) byId(key).textContent = value;
    }
    for (const section of document.querySelectorAll('[data-project]')) {
        section.hidden = (section.dataset.project === 'sample') !== sample;
    }
    if (canTrySample) byId('sampleZip').href = release;
    byId('switcher').setAttribute('aria-label', text.group);
    byId('choices').setAttribute('aria-label', text.taskGroup);
    byId('clients').setAttribute('aria-label', text.clientGroup);
    const alternate = pageLang === 'zh' ? '../' : 'zh/';
    byId('impact').href = (lang === pageLang ? '' : alternate) + 'impact.html';
    byId('previewGuide').href = (lang === pageLang ? '' : alternate) + 'preview.html';
    byId('previewGuide').textContent = lang === 'zh' ? '为什么 Game 面板中 PREVIEW 是 false？' : 'Why is PREVIEW false in the Game panel?';
    const language = byId('language');
    language.hreflang = language.lang = lang === 'zh' ? 'en' : 'zh-Hans';
    byId('tourCommand').textContent = `node scripts/project-tour.js --lang ${lang} --engine "${engine}"`;
    resetCopy(document.querySelector('[data-copy="tourCommand"]'));
    resetCopy(document.querySelector('[data-copy="checkPrompt"]'));
    resetCopy(document.querySelector('[data-copy="bridgeCommand"]'));
    resetCopy(document.querySelector('[data-copy="livePrompt"]'));
    displayImage();
    displayClient();
    displayTask();
    displayFrame();
}

function changeProject(useSample) {
    sample = useSample;
    byId('sampleAnswer').open = byId('setupDetails').open = false;
    updateUrl('project', sample ? 'sample' : null);
    render();
    byId('connectTitle').focus({ preventScroll: true });
    byId('connect').scrollIntoView();
}

if (canTrySample) {
    byId('trySample').onclick = () => changeProject(true);
    byId('ownProject').onclick = () => changeProject(false);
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
