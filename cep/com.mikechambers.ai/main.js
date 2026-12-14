/* Socket.IO Plugin for After Effects (CEP)
 * Main JavaScript file
 */

const csInterface = new CSInterface();
const APPLICATION = "illustrator";
const PROXY_URL = "http://localhost:3001";


let socket = null;

// Log function
function log(message) {
    const logArea = document.getElementById('messageLog');
    const timestamp = new Date().toLocaleTimeString();
    logArea.value += `[${timestamp}] ${message}\n`;
    logArea.scrollTop = logArea.scrollHeight;
}

// Update UI status
function updateStatus(connected) {
    const statusDot = document.getElementById('statusDot');
    const statusText = document.getElementById('statusText');
    const btnConnect = document.getElementById('btnConnect');

    if (connected) {
        statusDot.classList.add('connected');
        statusText.textContent = 'Connected';
        btnConnect.textContent = 'Disconnect';
    } else {
        statusDot.classList.remove('connected');
        statusText.textContent = 'Disconnected';
        btnConnect.textContent = 'Connect';
    }
}

// Handle incoming command packets
async function onCommandPacket(packet) {
    log(`Received command: ${packet.command.action}`);

    let out = {
        senderId: packet.senderId,
    };

    try {
        // Execute the command in After Effects (from commands.js)
        //const response = await executeCommand(packet.command);
        const response = await parseAndRouteCommand(packet.command);
        
        out.response = response;
        out.status = "SUCCESS";
        
        // 附帶作用中文件資訊。獨立 try：指令已經成功，取資訊失敗不可把整次改報成 FAILURE
        // （原本同一個 try：腳本成功但取資訊失敗時會回 FAILURE，呼叫端可能因此重送寫入腳本）。
        // executeExtendScript 只附精簡資訊（文件名、是否已存檔、圖層數、畫板數）：
        // 完整圖層清單每次約 4,500 字元，2026-12-14 實測占 53 次呼叫回應的 87%。
        // getActiveDocumentInfo、getDocuments 的回應本身就是文件資訊，不再重複附帶
        // （原本同一份完整資訊會在 response 與 document 各出現一次，也多跑一次查詢）。
        // 其餘指令（exportPNG、openFile）照舊附完整資訊；需要完整資訊時呼叫 getActiveDocumentInfo。
        try {
            const action = packet.command.action;
            if (action === "executeExtendScript") {
                out.document = await getActiveDocumentSummary();
            } else if (action !== "getActiveDocumentInfo" && action !== "getDocuments") {
                out.document = await getActiveDocumentInfo();
            }
        } catch (infoError) {
            out.documentError = `Could not read active document info: ${infoError.message}`;
            log(`Document info error: ${infoError.message}`);
        }

    } catch (e) {
        out.status = "FAILURE";
        out.message = `Error calling ${packet.command.action}: ${e.message}`;
        log(`Error: ${e.message}`);
    }

    return out;
}

// Connect to Socket.IO server
function connectToServer() {
    
    log(`Connecting to ${PROXY_URL}...`);
    
    socket = io(PROXY_URL, {
        transports: ["websocket", "polling"],

        // 原本未指定重連策略。evalScript 會阻塞面板執行緒，
        // 心跳逾時掉線後若不重連，面板 UI 會停在假的 Connected 狀態。
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 2000,
        reconnectionDelayMax: 10000,
    });

    socket.on("connect", () => {
        updateStatus(true);
        log(`Connected with ID: ${socket.id}`);
        socket.emit("register", { application: APPLICATION });
    });

    socket.on("command_packet", async (packet) => {
        log(`Received command packet`);
        const response = await onCommandPacket(packet);
        sendResponsePacket(response);
    });

    socket.on("registration_response", (data) => {
        log(`Registration confirmed: ${data.message || 'OK'}`);
    });

    socket.on("connect_error", (error) => {
        updateStatus(false);
        log(`Connection error: ${error.message}`);
    });

    socket.on("disconnect", (reason) => {
        updateStatus(false);
        log(`Disconnected: ${reason}`);

        // socket.io 對 "io server disconnect"（server 主動斷線 / proxy 重啟）
        // 不會自動重連，需自行處理。使用者按 Disconnect 屬於
        // "io client disconnect"，不該重連。
        if (reason === "io server disconnect") {
            log("伺服器端斷線，3 秒後重新連線...");
            setTimeout(() => {
                if (socket && !socket.connected) socket.connect();
            }, 3000);
        }
    });
}

// Disconnect from server
function disconnectFromServer() {
    if (socket && socket.connected) {
        socket.disconnect();
        log('Disconnected from server');
    }
}

// Send response packet
function sendResponsePacket(packet) {
    if (socket && socket.connected) {
        socket.emit("command_packet_response", { packet });
        log('Response sent');
        log(packet)
        return true;
    }
    return false;
}

// LocalStorage helpers
const CONNECT_ON_LAUNCH = "connectOnLaunch";

function saveSettings() {
    localStorage.setItem(CONNECT_ON_LAUNCH, 
        document.getElementById('chkConnectOnLaunch').checked);
}

function loadSettings() {
    const connectOnLaunch = localStorage.getItem(CONNECT_ON_LAUNCH) === 'true';
    
    document.getElementById('chkConnectOnLaunch').checked = connectOnLaunch;
    
    return connectOnLaunch;
}

// Event Listeners
document.getElementById('btnConnect').addEventListener('click', () => {
    if (socket && socket.connected) {
        disconnectFromServer();
    } else {
        connectToServer();
    }
    saveSettings();
});

document.getElementById('chkConnectOnLaunch').addEventListener('change', saveSettings);


function initializeExtension() {
    const csInterface = new CSInterface();
    const extensionPath = csInterface.getSystemPath(SystemPath.EXTENSION);
    const polyfillPath = extensionPath + '/jsx/json-polyfill.jsx';
    const utilsPath = extensionPath + '/jsx/utils.jsx';
    
    csInterface.evalScript(`$.evalFile("${polyfillPath}")`, function(result) {
        console.log('JSON polyfill loaded');
    });

    csInterface.evalScript(`$.evalFile("${utilsPath}")`, function(result) {
        console.log('utilsPath loaded');
    });
}

// Initialize on load
window.addEventListener('load', () => {
    initializeExtension()
    const connectOnLaunch = loadSettings();
    log('Plugin loaded');
    
    if (connectOnLaunch) {
        connectToServer();
    }
});
