# Local model setup

The core restaurant CLI needs only Node.js and pnpm. The complete web experience additionally uses Python, Faster Whisper, llama.cpp, and a Qwen GGUF model. These large assets are ignored by Git.

## Requirements

- Windows 10 or 11
- Node.js 22.13 or newer
- pnpm
- Python 3.10 or newer
- A working microphone for voice input
- About 3 GB of free disk space for local models and runtimes

## 1. Install JavaScript dependencies

```powershell
pnpm install
```

## 2. Prepare local speech recognition

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements-voice.txt
python -c "from huggingface_hub import snapshot_download; snapshot_download('Systran/faster-whisper-base.en', local_dir='models/faster-whisper-base.en')"
```

The application records from the Windows default input device. If recording is blocked, enable **Let desktop apps access your microphone** in Windows privacy settings.

## 3. Install llama.cpp

Download a Windows x64 release from the [llama.cpp releases page](https://github.com/ggml-org/llama.cpp/releases). Extract `llama-server.exe` and its adjacent DLL files into:

```text
runtime/llama.cpp/
```

The application starts this process on `127.0.0.1:4174` when General assistant mode is first used.

## 4. Download the local language model

Create the model directory and download the Qwen3 1.7B quantization expected by the application:

```powershell
New-Item -ItemType Directory -Path models -Force | Out-Null
curl.exe -L --output models\Qwen3-1.7B-Q4_K_M.gguf "https://huggingface.co/ggml-org/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf?download=true"
```

## 5. Start the app

```powershell
pnpm web
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). Local services use:

| Service | Address |
| --- | --- |
| Web app and API | `127.0.0.1:4173` |
| llama.cpp model server | `127.0.0.1:4174` |

## Troubleshooting

- **Microphone unavailable:** confirm the correct Windows input device is the system default and desktop microphone access is enabled.
- **Model server does not start:** confirm the GGUF filename and `runtime/llama.cpp/llama-server.exe` path exactly match the layout above.
- **First response is slow:** the model is loaded into memory on first use; later turns reuse the same process.
- **General answers are outdated:** the model runs offline and has no live web access.
