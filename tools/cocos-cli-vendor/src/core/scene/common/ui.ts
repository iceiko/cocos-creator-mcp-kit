// 来源：cocos-cli（MIT）cde05f0 src/core/scene/common/ui.ts
export type UIAlignType = 'top' | 'v-center' | 'bottom' | 'left' | 'h-center' | 'right';

export interface IUIService {
    alignSelection(type: UIAlignType): Promise<void>;
    distributeSelection(type: UIAlignType): Promise<void>;
}

export type IPublicUIService = IUIService;

export interface IUIEvents {
    'ui:align-selection': [type: UIAlignType];
    'ui:distribute-selection': [type: UIAlignType];
}
