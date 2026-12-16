'use strict';

const byId = id => document.getElementById(id);
const zh = document.documentElement.lang.startsWith('zh');
const choices = {
    both: {
        imports: 'EDITOR, EDITOR_NOT_IN_PREVIEW, PREVIEW',
        condition: 'PREVIEW || (EDITOR && !EDITOR_NOT_IN_PREVIEW)',
        comment: zh ? '在这里运行你的预览逻辑' : 'Run your preview logic here',
        scope: byId('scope').textContent,
    },
    game: {
        imports: 'EDITOR, EDITOR_NOT_IN_PREVIEW',
        condition: 'EDITOR && !EDITOR_NOT_IN_PREVIEW',
        comment: zh ? '在 Game 面板预览时运行' : 'Run in the editor preview',
        scope: zh ? '用来排查编辑器内预览。播放是否已开始，还要核对当前画面和日志。'
            : 'Use this for editor preview diagnostics. Check the frame and logs to confirm playback.',
    },
    run: {
        imports: 'EDITOR_NOT_IN_PREVIEW',
        condition: '!EDITOR_NOT_IN_PREVIEW',
        comment: zh ? '在这里运行游戏逻辑' : 'Run your game logic here',
        scope: zh ? '仅跳过普通编辑状态。调试包、正式包和其他运行环境也会执行。'
            : 'This skips only ordinary editing. It also runs in published games and other runtimes.',
    },
};

function copyControl(button, field) {
    const initial = button.textContent;
    let generation = 0;
    let timer;
    function reset() {
        ++generation;
        clearTimeout(timer);
        button.textContent = initial;
    }
    button.onclick = async () => {
        reset();
        const request = generation;
        try {
            await navigator.clipboard.writeText(field.textContent);
            if (request !== generation) return;
            button.textContent = zh ? '已复制' : 'Copied';
        } catch {
            if (request !== generation) return;
            getSelection().selectAllChildren(field);
            button.textContent = zh ? '文字已选中' : 'Text selected';
        }
        timer = setTimeout(reset, 1800);
    };
    return reset;
}

const resetCode = copyControl(byId('copyCode'), byId('snippet'));
copyControl(byId('copyPrompt'), byId('prompt'));

function selectMode(mode) {
    const choice = choices[mode];
    resetCode();
    byId(mode).checked = true;
    byId('snippet').textContent = `import { ${choice.imports} } from 'cc/env';\n\nif (${choice.condition}) {\n    // ${choice.comment}\n}`;
    byId('scope').textContent = choice.scope;
    const language = new URL(byId('language').href);
    language.searchParams.set('mode', mode);
    byId('language').href = language.href;
}

for (const radio of document.querySelectorAll('input[name=mode]')) {
    radio.onchange = () => {
        selectMode(radio.id);
        if (location.protocol === 'file:') return;
        const url = new URL(location.href);
        url.searchParams.set('mode', radio.id);
        history.replaceState(null, '', url);
    };
}
const requested = new URLSearchParams(location.search).get('mode');
selectMode(Object.hasOwn(choices, requested) ? requested : 'both');
