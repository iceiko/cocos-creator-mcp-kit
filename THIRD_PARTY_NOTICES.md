# Third-party notices

## cocos/cocos-cli

The headless backend uses portions of `cocos/cocos-cli` for serialization and Prefab handling. The following notice applies to the imported TypeScript in `tools/cocos-cli-vendor/src` and its bundled form in `tools/cocos-cli-vendor/dist/cocos-cli-serializer.js`. Include the notice with copies of these files.

The port pins commit `cde05f0f57db6a9df7d0ae65e03875efa21a1432`, adds source headers, normalizes line endings, skips `undefined` properties and preserves `__editorExtras__` for Creator 3.8.8. [Upstream source](https://github.com/cocos/cocos-cli/tree/cde05f0f57db6a9df7d0ae65e03875efa21a1432) · [Upstream license](https://github.com/cocos/cocos-cli/blob/cde05f0f57db6a9df7d0ae65e03875efa21a1432/LICENSE) · [Local changes](tools/cocos-cli-vendor/README.md)

```text
MIT License

Copyright (c) 2025 SUD

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Local Cocos Creator installation

The headless backend loads the engine from your local Cocos Creator installation. Your installation and its assets remain subject to their own license terms.
