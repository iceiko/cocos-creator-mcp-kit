// 来源：cocos-cli（MIT）cde05f0 src/core/scene/common/cli/scene.ts
import type { INodeIdentifier, INodeInfo } from './node';
import type { IComponentIdentifier } from './component';
import type { IBaseIdentifier } from '../editor/base';
import type { IPrefabInfo } from './prefab';

export interface ISceneInfo extends IBaseIdentifier {
    name: string;
    prefab: IPrefabInfo | null;
    children?: INodeIdentifier[];
    components?: IComponentIdentifier[];
}
