Kokoro 音色文件目录

首次运行时，Transformers.js 会自动从 HuggingFace 仓库
onnx-community/Kokoro-82M-v1.1-zh-ONNX 下载模型与音色 .bin 并缓存。

如需离线使用，可手动下载以下音色文件放入本目录：
  zf_001.bin（默认女声）
  zm_009.bin（男声示例）

运行时通过 voicePath: '/kokoro/voices' 解析 ${voicePath}/${voice}.bin。
