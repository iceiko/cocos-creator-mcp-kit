// 打包入口。EditorExtends 必须在引擎加载之前就能放到全局（引擎注册类时会调用它），所以它不能在顶层依赖 cc；
// Prefab 工具在顶层 import cc，只能等引擎加载完再取，因此放在 loadPrefabTools() 里按需加载。
import * as EditorExtends from './src/core/engine/editor-extends';

export { EditorExtends };

declare const require: (id: string) => any;

/** 引擎（cc 模块）加载完成之后调用。 */
export function loadPrefabTools(): { prefabUtils: any; editorPrefabUtils: any; register: any } {
    const { prefabUtils } = require('./src/core/scene/scene-process/service/prefab/utils');
    const { editorPrefabUtils } = require('./src/core/scene/scene-process/service/prefab/prefab-editor-utils');
    const { register } = require('./src/core/scene/scene-process/service/core/decorator');
    return { prefabUtils, editorPrefabUtils, register };
}
