# Model licenses

The app does not ship these models in its source. Each is downloaded from Hugging Face on first use (see `apps/desktop/resources/models.json`), except the speech detector, the pitch model and the male practice voice, which the installer includes.

| Model                                                     | Source                                                     | License    |
| --------------------------------------------------------- | ---------------------------------------------------------- | ---------- |
| Phone recognizer, wav2vec2-lv-60-espeak-cv-ft             | `onnx-community/wav2vec2-lv-60-espeak-cv-ft-ONNX`          | Apache-2.0 |
| Moonshine v2 Small, English streaming model               | `moonshine-ai/moonshine-voice-assets`                      | MIT        |
| Reference voice, Kokoro-82M                               | `onnx-community/Kokoro-82M-v1.0-ONNX`                      | Apache-2.0 |
| Male practice voice, Kokoro-82M `am_michael` pack         | `onnx-community/Kokoro-82M-v1.0-ONNX`                      | Apache-2.0 |
| Mandarin recognizer, wav2vec2-large-xlsr-53-chinese-zh-cn | `onnx-community/wav2vec2-large-xlsr-53-chinese-zh-cn-ONNX` | Apache-2.0 |
| Speech detector, Silero VAD                               | `snakers4/silero-vad`                                      | MIT        |
| Pitch tracker, SwiftF0 0.3.0                              | `lars76/swift-f0`                                          | MIT        |

The score's constants were fitted on [speechocean762](https://huggingface.co/datasets/mispeech/speechocean762) (Apache-2.0 on its dataset card). No recording from it is included.
