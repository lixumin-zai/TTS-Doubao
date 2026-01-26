import asyncio
import aiohttp
import json
import uuid
import os
import traceback
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

import dotenv
dotenv.load_dotenv()

app = FastAPI()

_AAC_SAMPLE_RATES = {
    0: 96000,
    1: 88200,
    2: 64000,
    3: 48000,
    4: 44100,
    5: 32000,
    6: 24000,
    7: 22050,
    8: 16000,
    9: 12000,
    10: 11025,
    11: 8000,
    12: 7350,
}


def _parse_adts_frames(buf: bytearray):
    frames = 0
    sample_rate = None

    while True:
        if len(buf) < 7:
            break

        sync_pos = -1
        for i in range(len(buf) - 1):
            if buf[i] == 0xFF and (buf[i + 1] & 0xF0) == 0xF0:
                sync_pos = i
                break
        if sync_pos < 0:
            buf.clear()
            break
        if sync_pos > 0:
            del buf[:sync_pos]
            if len(buf) < 7:
                break

        protection_absent = buf[1] & 0x01
        header_len = 7 if protection_absent else 9
        if len(buf) < header_len:
            break

        sampling_idx = (buf[2] & 0x3C) >> 2
        sr = _AAC_SAMPLE_RATES.get(sampling_idx)
        if sr and not sample_rate:
            sample_rate = sr

        frame_length = ((buf[3] & 0x03) << 11) | (buf[4] << 3) | ((buf[5] & 0xE0) >> 5)
        if frame_length < header_len:
            del buf[:1]
            continue
        if len(buf) < frame_length:
            break

        del buf[:frame_length]
        frames += 1

    return frames, sample_rate


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configuration from temp.py
# In a real app, these should probably be environment variables or passed from frontend if safe
CONFIG = {
    "speaker": "zh_female_wenroutaozi_v2_mars_bigtts",
    "device_id": os.getenv("DEVICE_ID"),
    "web_id": os.getenv("WEB_ID"),
    "tea_uuid": os.getenv("TEA_UUID"),
    "cookie": os.getenv("COOKIE")
}

@app.websocket("/ws/tts")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    
    try:
        # 1. Receive configuration and text from frontend
        data = await websocket.receive_json()
        text = data.get("text", "")
        speed = data.get("speed", 20)
        pitch = data.get("pitch", 0)
        speaker = data.get("speaker", CONFIG["speaker"])
        print(speaker)
        # 2. Setup connection to Doubao TTS
        web_tab_id = str(uuid.uuid4())
        base_url = "wss://ws-samantha.doubao.com/samantha/audio/tts"
        params = {
            "speaker": speaker,
            "format": "aac",
            "mode": "0",
            "speech_rate": str(speed),
            "pitch": str(pitch),
            "language": "zh",
            "browser_language": "zh-CN",
            "device_platform": "web",
            "aid": "586864",
            "real_aid": "586864",
            "pkg_type": "release_version",
            "device_id": CONFIG["device_id"],
            "tea_uuid": CONFIG["tea_uuid"],
            "web_id": CONFIG["web_id"],
            "is_new_user": "0",
            "region": "CN",
            "sys_region": "CN",
            "use-olympus-account": "1",
            "samantha_web": "1",
            "version": "1.35.0",
            "version_code": "20800",
            "pc_version": "1.35.0",
            "web_tab_id": web_tab_id
        }
        
        headers = {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36",
            "Origin": "chrome-extension://dbjibobgilijgolhjdcbdebjhejelffo",
            "Pragma": "no-cache",
            "Cache-Control": "no-cache",
            "Accept-Language": "zh-CN,zh;q=0.9",
            "Accept-Encoding": "gzip, deflate",
            "Cookie": CONFIG["cookie"]
        }

        aac_buf = bytearray()
        total_frames = 0
        sample_rate = None

        async with aiohttp.ClientSession() as session:
            async with session.ws_connect(base_url, params=params, headers=headers) as upstream_ws:
                # Send text
                send_data = {
                    "event": "text",
                    "podcast_extra": {"role": ""},
                    "text": text
                }
                await upstream_ws.send_str(json.dumps(send_data))
                await upstream_ws.send_str(json.dumps({"event": "finish"}))
                
                # Stream responses back to frontend
                async for msg in upstream_ws:
                    if msg.type == aiohttp.WSMsgType.BINARY:
                        # Send audio chunk as bytes
                        aac_buf.extend(msg.data)
                        frames, sr = _parse_adts_frames(aac_buf)
                        if frames:
                            total_frames += frames
                        if sr and not sample_rate:
                            sample_rate = sr
                        await websocket.send_bytes(msg.data)
                    elif msg.type == aiohttp.WSMsgType.TEXT:
                        # Send event as JSON
                        resp = json.loads(msg.data)
                        if sample_rate and total_frames:
                            resp["audio_time"] = (total_frames * 1024) / sample_rate
                        await websocket.send_json(resp)
                    elif msg.type == aiohttp.WSMsgType.CLOSED:
                        break
                    elif msg.type == aiohttp.WSMsgType.ERROR:
                        break
                        
    except WebSocketDisconnect:
        print("Client disconnected")
    except Exception as e:
        traceback.print_exc()
        try:
            await websocket.send_json({"error": str(e)})
        except:
            pass

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=9000)
