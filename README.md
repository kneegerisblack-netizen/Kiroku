# Kiroku

![Release](https://img.shields.io/github/v/release/kneegerisblack-netizen/Kiroku?style=flat-square&color=blue)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Android%20%7C%20Web-brightgreen?style=flat-square)
![License](https://img.shields.io/badge/storage-offline--first-lightgrey?style=flat-square)

**更清爽、開箱即用的 Bangumi 追番紀錄工具。**  
離線優先、深色介面、無需架設伺服器，直接提供 **Windows 獨立版**、**Android 原生版** 與 **網頁版**。

🔗 **線上體驗：** [kiroku-pi.vercel.app](https://kiroku-pi.vercel.app) | ⬇️ **下載安裝：** [Releases](https://github.com/kneegerisblack-netizen/Kiroku/releases)

---

## 畫面預覽

> *(拖曳你的桌面版 / 手機版截圖到這裡，取代這行文字，效果會最好！)*

---

## 為什麼做 Kiroku？

- **不用再依賴伺服器或代理：** Windows（Electron）與 Android（Capacitor）獨立版皆內建 API 請求處理，直接串接 **Bangumi**、**Anitabi** 與 **LiveChart**，下載就能搜、就能用。
- **離線優先、極速反應：** 所有紀錄存在本地 **IndexedDB (Dexie)**，不卡頓、不收集你的隱私資料。
- **專為華語圈設計：** 內建 **OpenCC 簡繁轉換**，不管是習慣繁體還是簡體都能順暢搜尋與瀏覽。
- **視覺化統計：** 內建追番進度與圖表，一眼看懂自己的觀看紀錄。

---

## 下載方式

前往 **[Releases](https://github.com/kneegerisblack-netizen/Kiroku/releases)** 頁面下載最新版本：

| 平台 | 檔案 | 說明 |
| :--- | :--- | :--- |
| **Windows** | `Kiroku 1.0.0.exe` | 免安裝可攜版（Electron），雙擊即開。*未簽章程式若遇 SmartScreen 警告，點「其他資訊 → 仍要執行」即可。* |
| **Android** | `Kiroku-1.0.0-android.apk` | 原生安裝檔（Capacitor），下載後直接安裝。*系統提示時請允許安裝未知來源應用。* |
| **Web** | [kiroku-pi.vercel.app](https://kiroku-pi.vercel.app) | 支援 PWA，免下載直接使用。 |

---

## 本地開發與建置

```bash
# 安裝依賴
npm install

# 啟動開發伺服器
npm run dev

# 建置網頁正式版
npm run build

# 打包 Windows 免安裝可攜版 (.exe)
npm run dist:exe
