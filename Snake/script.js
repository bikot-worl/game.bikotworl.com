(function () {
    const queue = [];
    let showing = false;
    const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function parse(message) {
        const msg = String(message);
        if (/^¡?Éxito|correctamente/i.test(msg)) {
            const m = msg.match(/^¡Éxito!\s*Bienvenido\/a,\s*(.+?)\.\s*(Ahora.*)$/);
            if (m) {
                return { type: 'success', icon: 'fa-trophy', title: '¡Bienvenido/a!',
                    html: `<span class="snk-alert-name">${esc(m[1])}</span><br>${esc(m[2])}` };
            }
            return { type: 'success', icon: 'fa-circle-check', title: '¡Listo!', html: esc(msg.replace(/^¡Éxito!\s*/, '')) };
        }
        if (/error|no está disponible|no hay sesión|no se pudo/i.test(msg)) {
            return { type: 'error', icon: 'fa-triangle-exclamation', title: '¡Ups!', html: esc(msg) };
        }
        return { type: 'info', icon: 'fa-circle-info', title: 'Aviso', html: esc(msg) };
    }

    function next() {
        if (showing || !queue.length) return;
        showing = true;
        const d = parse(queue.shift());
        const overlay = document.createElement('div');
        overlay.className = 'snk-alert-overlay';
        overlay.innerHTML =
            `<div class="snk-alert ${d.type}" role="alertdialog" aria-modal="true">
                <div class="snk-alert-icon"><i class="fa-solid ${d.icon}"></i></div>
                <h3 class="snk-alert-title">${d.title}</h3>
                <p class="snk-alert-text">${d.html}</p>
                <button class="snk-alert-btn" type="button">¡Genial!</button>
            </div>`;
        const close = () => { overlay.remove(); showing = false; next(); };
        overlay.querySelector('.snk-alert-btn').addEventListener('click', close);
        document.body.appendChild(overlay);
    }

    window.alert = function (message) { queue.push(message); next(); };
})();

const firebaseConfig = {
    apiKey: "AIzaSyAlILlcaZIx6USvZRRsqGGDfCE9Um5Ckxg",
    authDomain: "bikotgame.firebaseapp.com",
    databaseURL: "https://bikotgame-default-rtdb.firebaseio.com",
    projectId: "bikotgame",
    storageBucket: "bikotgame.firebasestorage.app",
    messagingSenderId: "828581080458",
    appId: "1:828581080458:web:05c00bd1a30401f8c66c73",
    measurementId: "G-ZS6JEJ497B"
};

// ---------- Conexión con Firebase (se reintenta cuando vuelve internet) ----------
const FIREBASE_SDK = ['app', 'auth', 'firestore'].map(
    (n) => `https://www.gstatic.com/firebasejs/10.14.1/firebase-${n}-compat.js`);
const loadedScripts = new Set();
let auth = null;
let db = null;
let FieldValue;
let leaderboardCol;
let usernamesCol;
let isFirebaseConnected = false;
let connecting = null;

function loadScript(src) {
    if (loadedScripts.has(src)) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = src;
        el.onload = () => { loadedScripts.add(src); resolve(); };
        el.onerror = () => { el.remove(); reject(new Error('Sin conexión')); };
        document.head.appendChild(el);
    });
}

function connectFirebase() {
    if (isFirebaseConnected) return Promise.resolve(true);
    if (!connecting) {
        connecting = (async () => {
            try {
                for (const src of FIREBASE_SDK) await loadScript(src);
                if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
                auth = firebase.auth();
                db = firebase.firestore();
                FieldValue = firebase.firestore.FieldValue;
                leaderboardCol = db.collection('leaderboard_snake_game');
                usernamesCol = db.collection('usernames');
                isFirebaseConnected = true;
                auth.onAuthStateChanged(onUserChanged);
                return true;
            } catch (e) {
                return false;
            } finally {
                connecting = null;
            }
        })();
    }
    return connecting;
}

function onUserChanged(user) {
    if (user) localStorage.setItem('snakeLastUid', user.uid);
    else localStorage.removeItem('snakeLastUid');
    updateSessionUI(user ? user.email : null);
    if (user) flushPending();
}

// ---------- Récords pendientes de subir ----------
const PENDING_KEY = 'snakePendingRecords';
let flushing = false;

function readPending() {
    try { return JSON.parse(localStorage.getItem(PENDING_KEY)) || {}; }
    catch (e) { return {}; }
}

function writePending(all) {
    localStorage.setItem(PENDING_KEY, JSON.stringify(all));
    updatePendingLabel();
}

function currentUid() {
    return (auth && auth.currentUser && auth.currentUser.uid) || localStorage.getItem('snakeLastUid');
}

function updatePendingLabel() {
    const rec = readPending()[currentUid()];
    const el = document.getElementById('pendingStatus');
    el.textContent = rec && rec.offline ? `Récord de ${rec.score} pendiente de subir` : '';
}

// Guarda primero en el teléfono; así no se pierde aunque se cierre la app.
function queueRecord(score, speed) {
    const uid = currentUid();
    if (!uid || score <= 0) return;
    const all = readPending();
    if (!all[uid] || score > all[uid].score) {
        all[uid] = { score: score, speed: speed, offline: false };
        writePending(all);
    }
}

// Sube el récord solo si supera al que ya está en la clasificación.
function uploadRecord(user, rec) {
    const recordRef = leaderboardCol.doc(user.uid);
    const userRef = usernamesCol.doc(user.uid);
    return db.runTransaction(async (tx) => {
        const current = await tx.get(recordRef);
        const profile = await tx.get(userRef);
        if (current.exists && rec.score <= (current.data().score || 0)) return false;
        const username = (profile.exists && profile.data().displayName)
            || user.displayName || user.email.split('@')[0];
        tx.set(recordRef, {
            uid: user.uid,
            username: username,
            score: rec.score,
            speed: rec.speed,
            timestamp: FieldValue.serverTimestamp()
        }, { merge: true });
        tx.set(userRef, { snakeHighscore: rec.score }, { merge: true });
        return true;
    });
}

async function flushPending() {
    const user = auth && auth.currentUser;
    if (flushing || !user) return;
    const rec = readPending()[user.uid];
    if (!rec) return;
    flushing = true;
    let done = false;
    try {
        const uploaded = await uploadRecord(user, rec);
        done = true;
        const all = readPending();
        if (all[user.uid] && all[user.uid].score <= rec.score) {
            delete all[user.uid];
            writePending(all);
        }
        showNotification(uploaded);
        if (uploaded && rec.offline && !gameRunning) {
            alert(`¡Éxito! Tu récord de ${rec.score} puntos ya se subió a la clasificación.`);
        }
    } catch (e) {
        const all = readPending();
        if (all[user.uid]) {
            all[user.uid].offline = true;
            writePending(all);
        }
    } finally {
        flushing = false;
    }
    if (done && readPending()[user.uid]) flushPending();
}

async function retrySync() {
    if (isFirebaseConnected && !readPending()[currentUid()]) return;
    if (await connectFirebase()) {
        flushPending();
        return;
    }
    const all = readPending();
    const rec = all[currentUid()];
    if (rec && !rec.offline) {
        rec.offline = true;
        writePending(all);
    }
}

window.addEventListener('online', retrySync);
document.addEventListener('visibilitychange', () => { if (!document.hidden) retrySync(); });
setInterval(retrySync, 30000);

const CLASIFICACION_URL = "https://game.bikotworl.com/Snake/Records.html?from=game";

function openAuthModal() {
    document.getElementById('authModal').style.display = 'flex';
    document.getElementById('authMessage').textContent = '';
}

function closeAuthModal() {
    document.getElementById('authModal').style.display = 'none';
}

function displayAuthMessage(message, isError) {
    const authMessage = document.getElementById('authMessage');
    authMessage.textContent = message;
    authMessage.style.color = isError ? '#F44336' : '#4CAF50';
}

const IS_APP = typeof window.AndroidBridge !== 'undefined';

async function signInWithGoogle() {
    if (!isFirebaseConnected && !(await connectFirebase())) {
        alert("La conexión para iniciar sesión no está disponible.");
        return;
    }
    if (IS_APP) {
        displayAuthMessage('Abriendo Google...', false);
        window.AndroidBridge.signIn();
        return;
    }
    const provider = new firebase.auth.GoogleAuthProvider();
    await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
    try {
        const result = await auth.signInWithPopup(provider);
        const user = result.user;
        await initializeUserRecord(user);
        closeAuthModal();
        showNotification(true);
        alert(`¡Éxito! Bienvenido/a, ${user.displayName || user.email.split('@')[0]}. Ahora tus récords se enviarán.`);
    } catch (error) {
        let errorMessage = 'Error al iniciar sesión con Google. Inténtalo de nuevo.';
        if (error.code === 'auth/popup-closed-by-user') {
            errorMessage = 'La ventana de inicio de sesión fue cerrada.';
        } else if (error.code === 'auth/cancelled-popup-request') {
            errorMessage = 'La cancelación fue cancelada.';
        }
        displayAuthMessage(errorMessage, true);
    }
}

window.onNativeGoogleToken = async function (idToken) {
    if (!(await connectFirebase())) {
        displayAuthMessage('La conexión para iniciar sesión no está disponible.', true);
        return;
    }
    try {
        const credential = firebase.auth.GoogleAuthProvider.credential(idToken);
        const result = await auth.signInWithCredential(credential);
        const user = result.user;
        await initializeUserRecord(user);
        closeAuthModal();
        showNotification(true);
        alert(`¡Éxito! Bienvenido/a, ${user.displayName || user.email.split('@')[0]}. Ahora tus récords se enviarán.`);
    } catch (error) {
        displayAuthMessage('Error al iniciar sesión (' + (error.code || 'desconocido') + ').', true);
    }
};

window.onNativeGoogleError = function (message) {
    displayAuthMessage(message || 'No se pudo iniciar sesión con Google.', true);
};

async function initializeUserRecord(user) {
    if (!isFirebaseConnected || !usernamesCol) return;
    const userDocRef = usernamesCol.doc(user.uid);
    const doc = await userDocRef.get();
    if (!doc.exists) {
        const initialDisplayName = user.displayName || user.email.split('@')[0];
        await userDocRef.set({
            uid: user.uid,
            displayName: initialDisplayName,
            email: user.email,
            photoURL: user.photoURL || null,
            createdAt: FieldValue.serverTimestamp(),
            snakeHighscore: 0,
        }, { merge: true });
    }
}

function logout() {
    if (!auth) return;
    if (IS_APP) { window.AndroidBridge.signOut(); }
    auth.signOut()
    .then(() => {
        updateSessionUI(null);
        document.getElementById('authModal').style.display = 'none';
        alert("¡Sesión cerrada correctamente!");
    }).catch(() => {
        alert("Error al cerrar sesión.");
    });
}

async function getAliasFromUID(uid) {
    if (!isFirebaseConnected || !usernamesCol) return "Usuario Offline";
    try {
        const doc = await usernamesCol.doc(uid).get();
        if (doc.exists && doc.data().displayName) {
            return doc.data().displayName;
        }
        const user = auth.currentUser;
        if (user) {
            return user.displayName || user.email.split('@')[0] || "Usuario Desconocido";
        }
        return "Usuario Desconocido";
    } catch (e) {
        return (auth.currentUser && auth.currentUser.displayName) || "Jugador";
    }
}

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const scoreElement = document.getElementById('score');
const highScoreElement = document.getElementById('highScore');
const startModal = document.getElementById('startModal');
const gameOverModal = document.getElementById('gameOverModal');
const pauseButton = document.getElementById('pauseButton');
const pauseModal = document.getElementById('pauseModal');
const resumeButton = document.getElementById('resumeButton');
const exitButton = document.getElementById('exitButton');
const finalScoreValueElement = document.getElementById('finalScoreValue');
const finalHighScoreValueElement = document.getElementById('finalHighScoreValue');
const playAgainBtn = document.getElementById('playAgainBtn');
const reviveBtn = document.getElementById('reviveBtn');
const reviveMessage = document.getElementById('reviveMessage');
const sessionStatusElement = document.getElementById('sessionStatus');
const notificationIcon = document.getElementById('notification-icon');
const mainLoginButton = document.getElementById('mainLoginButton');
const mainLogoutButton = document.getElementById('mainLogoutButton');
const infoModal = document.getElementById('infoModal');
const btnInformacion = document.getElementById('btnInformacion');
const closeInfoBtn = document.getElementById('closeInfoBtn');

let currentUser = null;
let gameSpeedName = 'Normal (Medio)';
const tileCount = 25;
let gridSize = canvas.width / tileCount;
let snake = [{ x: 12, y: 12 }];
let food = { x: 5, y: 5 };
let velocityX = 0;
let velocityY = 0;
let score = 0;
let gameSpeed = 100;
let intervalId;
let gameRunning = false;
let gamePaused = false;
const directionQueue = [];
let currentDirection = 'ArrowRight';
let reviveUsed = false;   // solo una oportunidad por partida
let showingAd = false;

function openInfoModal() {
    infoModal.style.display = 'flex';
}

function closeInfoModal() {
    infoModal.style.display = 'none';
}

function loadHighScore() {
    const high = localStorage.getItem('snakeHighScore') || 0;
    highScoreElement.textContent = `Mejor: ${high}`;
    return parseInt(high);
}

function saveHighScore(newScore) {
    const currentHigh = loadHighScore();
    if (newScore > currentHigh) {
        localStorage.setItem('snakeHighScore', newScore);
        highScoreElement.textContent = `Mejor: ${newScore}`;
    }
}

let notificationTimeout;
function showNotification(isSuccess) {
    clearTimeout(notificationTimeout);
    notificationIcon.style.display = 'none';
    notificationIcon.classList.remove('success', 'error', 'show-animation');
    if (isSuccess) {
        notificationIcon.innerHTML = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="3.500" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>';
        notificationIcon.classList.add('success');
    } else {
        notificationIcon.innerHTML = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="3.500" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
        notificationIcon.classList.add('error');
    }
    notificationIcon.style.display = 'flex';
    setTimeout(() => {
        notificationIcon.classList.add('show-animation');
    }, 50);
    notificationTimeout = setTimeout(() => {
        notificationIcon.style.display = 'none';
    }, 2500);
}

async function updateSessionUI(userEmail) {
    if (userEmail && auth && auth.currentUser) {
        const uid = auth.currentUser.uid;
        const username = await getAliasFromUID(uid);
        currentUser = username;
        sessionStatusElement.textContent = `Sesión: ${currentUser} (Activa)`;
        sessionStatusElement.style.color = 'lightgreen';
        mainLoginButton.style.display = 'none';
        mainLogoutButton.style.display = 'block';
    } else {
        currentUser = null;
        sessionStatusElement.textContent = `Sesión: No iniciada`;
        sessionStatusElement.style.color = 'var(--color-naranja-claro)';
        mainLoginButton.style.display = 'block';
        mainLogoutButton.style.display = 'none';
    }
    updatePendingLabel();
}

function placeFood() {
    let newFoodPos;
    do {
        newFoodPos = {
            x: Math.floor(Math.random() * tileCount),
            y: Math.floor(Math.random() * tileCount)
        };
    } while (snake.some(part => part.x === newFoodPos.x && part.y === newFoodPos.y));
    food = newFoodPos;
}

function updateVelocity() {
    if (directionQueue.length > 0) {
        const nextKey = directionQueue.shift();
        const previous = currentDirection;
        switch (nextKey) {
            case 'ArrowUp':
                if (currentDirection !== 'ArrowDown') { velocityX = 0; velocityY = -1; currentDirection = 'ArrowUp'; }
                break;
            case 'ArrowDown':
                if (currentDirection !== 'ArrowUp') { velocityX = 0; velocityY = 1; currentDirection = 'ArrowDown'; }
                break;
            case 'ArrowLeft':
                if (currentDirection !== 'ArrowRight') { velocityX = -1; velocityY = 0; currentDirection = 'ArrowLeft'; }
                break;
            case 'ArrowRight':
                if (currentDirection !== 'ArrowLeft') { velocityX = 1; velocityY = 0; currentDirection = 'ArrowRight'; }
                break;
        }
        if (currentDirection !== previous) SnakeAudio.turn();
    }
}

function gameLoop() {
    if (!gameRunning || gamePaused) return;
    updateVelocity();
    const head = { x: snake[0].x + velocityX, y: snake[0].y + velocityY };
    if (head.x < 0 || head.x >= tileCount || head.y < 0 || head.y >= tileCount || snake.slice(1).some(part => part.x === head.x && part.y === head.y)) {
        gameOver();
        return;
    }
    snake.unshift(head);
    if (head.x === food.x && head.y === food.y) {
        score += 1;
        scoreElement.textContent = `Puntuación: ${score}`;
        placeFood();
    } else {
        snake.pop();
    }
    drawGame();
}

function drawGame() {
    ctx.fillStyle = '#3b4252';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let i = 0; i < tileCount; i++) {
        ctx.beginPath();
        ctx.moveTo(i * gridSize, 0);
        ctx.lineTo(i * gridSize, canvas.height);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i * gridSize);
        ctx.lineTo(canvas.width, i * gridSize);
        ctx.stroke();
    }
    ctx.fillStyle = '#ffb86c';
    ctx.beginPath();
    ctx.arc(food.x * gridSize + gridSize / 2, food.y * gridSize + gridSize / 2, gridSize / 2 * 0.7, 0, Math.PI * 2);
    ctx.fill();
    snake.forEach((part, index) => {
        ctx.fillStyle = '#EA7900';
        ctx.strokeStyle = '#282c34';
        ctx.lineWidth = 2;
        const x = part.x * gridSize;
        const y = part.y * gridSize;
        const radius = gridSize / 4;
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.lineTo(x + gridSize - radius, y);
        ctx.quadraticCurveTo(x + gridSize, y, x + gridSize, y + radius);
        ctx.lineTo(x + gridSize, y + gridSize - radius);
        ctx.quadraticCurveTo(x + gridSize, y + gridSize, x + gridSize - radius, y + gridSize);
        ctx.lineTo(x + radius, y + gridSize);
        ctx.quadraticCurveTo(x, y + gridSize, x, y + gridSize - radius);
        ctx.lineTo(x, y + radius);
        ctx.quadraticCurveTo(x, y, x + radius, y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (index === 0) {
            ctx.fillStyle = 'white';
            const eyeSize = gridSize * 0.15;
            const offset = gridSize * 0.35;
            const center = { x: x + gridSize / 2, y: y + gridSize / 2 };
            let vx = velocityX;
            let vy = velocityY;
            if (gamePaused || (vx === 0 && vy === 0)) {
                if (currentDirection === 'ArrowLeft') { vx = -1; vy = 0; }
                else if (currentDirection === 'ArrowUp') { vx = 0; vy = -1; }
                else if (currentDirection === 'ArrowDown') { vx = 0; vy = 1; }
                else { vx = 1; vy = 0; }
            }
            let eye1 = { x: center.x, y: center.y };
            let eye2 = { x: center.x, y: center.y };
            if (vx === 1) { eye1.x += offset / 2; eye1.y -= offset / 2; eye2.x += offset / 2; eye2.y += offset / 2; }
            else if (vx === -1) { eye1.x -= offset / 2; eye1.y -= offset / 2; eye2.x -= offset / 2; eye2.y += offset / 2; }
            else if (vy === -1) { eye1.x -= offset / 2; eye1.y -= offset / 2; eye2.x += offset / 2; eye2.y -= offset / 2; }
            else if (vy === 1) { eye1.x -= offset / 2; eye1.y += offset / 2; eye2.x += offset / 2; eye2.y += offset / 2; }
            ctx.beginPath(); ctx.arc(eye1.x, eye1.y, eyeSize, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.arc(eye2.x, eye2.y, eyeSize, 0, Math.PI * 2); ctx.fill();
        }
    });
}

function changeDirection(key) {
    if (!gameRunning || gamePaused) return;
    if (directionQueue.length < 2) {
        directionQueue.push(key);
    }
}

function togglePause() {
    const isInfoVisible = getComputedStyle(infoModal).display !== 'none';
    const isStartVisible = getComputedStyle(startModal).display !== 'none';
    const isGameOverVisible = getComputedStyle(gameOverModal).display !== 'none';

    if (!gameRunning || isGameOverVisible || isStartVisible || isInfoVisible) {
        return;
    }
    gamePaused = !gamePaused;
    if (gamePaused) {
        clearInterval(intervalId);
        pauseModal.style.display = 'flex';
        pauseButton.innerHTML = '<i class="fa-solid fa-play"></i>';
    } else {
        pauseModal.style.display = 'none';
        intervalId = setInterval(gameLoop, gameSpeed);
        pauseButton.innerHTML = '<i class="fa-solid fa-pause"></i>';
    }
}

function exitGame() {
    if (!gameRunning) return;
    gameRunning = false;
    gamePaused = false;
    clearInterval(intervalId);
    pauseModal.style.display = 'none';
    pauseButton.style.display = 'none';
    startModal.style.display = 'flex';
    snake = [{ x: 12, y: 12 }];
    score = 0;
    scoreElement.textContent = `Puntuación: 0`;
    drawGame();
}

function drawCountdown(count) {
    drawGame();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = "bold 100px 'Segoe UI', Arial";
    ctx.fillStyle = 'white';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (count > 0) {
        ctx.fillText(count, canvas.width / 2, canvas.height / 2);
    } else if (count === 0) {
        ctx.font = "bold 50px 'Segoe UI', Arial";
        ctx.fillText("¡GO!", canvas.width / 2, canvas.height / 2);
    }
}

function showCountdown(speed, speedName) {
    SnakeAudio.start();
    startModal.style.display = 'none';
    gameSpeed = speed;
    gameSpeedName = speedName;
    reviveUsed = false;
    currentDirection = 'ArrowRight';
    velocityX = 1;
    velocityY = 0;
    snake = [{ x: 12, y: 12 }];
    placeFood();
    drawGame();
    pauseButton.style.display = 'flex';
    pauseButton.innerHTML = '<i class="fa-solid fa-pause"></i>';
    runCountdown(() => startGame(gameSpeed));
}

function runCountdown(onDone) {
    let count = 3;
    const countdownInterval = setInterval(() => {
        drawCountdown(count);
        count--;
        if (count < 0) {
            clearInterval(countdownInterval);
            onDone();
        }
    }, 1000);
}

function startGame(speed) {
    if (gameRunning) return;
    score = 0;
    scoreElement.textContent = `Puntuación: 0`;
    gameRunning = true;
    gamePaused = false;
    pauseButton.innerHTML = '<i class="fa-solid fa-pause"></i>';
    directionQueue.length = 0;
    intervalId = setInterval(gameLoop, speed);
    drawGame();
}

function gameOver() {
    gameRunning = false;
    gamePaused = false;
    clearInterval(intervalId);
    pauseButton.style.display = 'none';
    saveHighScore(score);
    queueRecord(score, gameSpeedName);
    retrySync();
    finalScoreValueElement.textContent = score;
    finalHighScoreValueElement.textContent = loadHighScore();
    reviveMessage.textContent = '';
    updateReviveButton();
    if (IS_APP && !reviveUsed) window.AndroidBridge.loadRewarded();
    gameOverModal.style.display = 'flex';
}

// ---------- Revivir viendo un anuncio (solo en la app) ----------
function updateReviveButton() {
    if (!IS_APP || reviveUsed) {
        reviveBtn.style.display = 'none';
        return;
    }
    const ready = window.AndroidBridge.isRewardedReady();
    reviveBtn.style.display = 'block';
    reviveBtn.disabled = !ready || showingAd;
    reviveBtn.textContent = ready ? 'Revivir (ver anuncio)' : 'Cargando anuncio…';
}

window.onRewardedReady = function () {
    updateReviveButton();
};

window.onRewardedUnavailable = function () {
    if (!reviveUsed) {
        reviveBtn.disabled = true;
        reviveBtn.textContent = 'Anuncio no disponible';
    }
};

window.onRewardResult = function (earned) {
    if (!showingAd) return;
    showingAd = false;
    playAgainBtn.disabled = false;
    if (earned) {
        revive();
    } else {
        reviveMessage.textContent = 'Debes ver el anuncio completo para revivir.';
        updateReviveButton();
    }
};

// Acomoda la serpiente (mismo tamaño) en zigzag, con la cabeza al centro y camino libre.
function safeSnake(length) {
    const body = [];
    for (let x = 12; x >= 0; x--) body.push({ x: x, y: 12 });
    for (let y = 13; y < tileCount; y++) {
        for (let i = 0; i < tileCount; i++) {
            body.push({ x: y % 2 === 1 ? i : tileCount - 1 - i, y: y });
        }
    }
    while (body.length < length) body.push({ ...body[body.length - 1] });
    return body.slice(0, length);
}

function revive() {
    reviveUsed = true;
    gameOverModal.style.display = 'none';
    snake = safeSnake(snake.length);
    currentDirection = 'ArrowRight';
    velocityX = 1;
    velocityY = 0;
    directionQueue.length = 0;
    if (snake.some(part => part.x === food.x && part.y === food.y)) placeFood();
    drawGame();
    pauseButton.style.display = 'flex';
    pauseButton.innerHTML = '<i class="fa-solid fa-pause"></i>';
    runCountdown(() => {
        gameRunning = true;
        gamePaused = false;
        directionQueue.length = 0;
        intervalId = setInterval(gameLoop, gameSpeed);
        drawGame();
        if (document.hidden) togglePause();
    });
}

function setupResponsiveControls() {
    const isLargeScreen = window.matchMedia('(min-width: 769px)').matches;
    const isTouchDevice = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    const showDesktopLayout = isLargeScreen && !isTouchDevice;

    const controlsContainer = document.querySelector('.controls-container') || document.querySelector('.controls') || document.getElementById('controls');
    let pcControlsFooter = document.getElementById('pcControlsFooter');

    const targetSize = showDesktopLayout ? 650 : 375;
    if (canvas.width !== targetSize || canvas.height !== targetSize) {
        canvas.width = targetSize;
        canvas.height = targetSize;
    }
    gridSize = canvas.width / tileCount;
    drawGame();

    if (showDesktopLayout) {
        if (controlsContainer) {
            controlsContainer.style.display = 'none';
        }
        if (!pcControlsFooter) {
            pcControlsFooter = document.createElement('div');
            pcControlsFooter.id = 'pcControlsFooter';
            pcControlsFooter.style.textAlign = 'center';
            pcControlsFooter.style.marginTop = '15px';
            pcControlsFooter.style.fontSize = '14px';
            pcControlsFooter.style.color = '#ffffff';
            pcControlsFooter.style.fontWeight = 'bold';

            const gameContainer = canvas.parentElement;
            gameContainer.appendChild(pcControlsFooter);
        }
        pcControlsFooter.textContent = 'Controles en PC: Movimiento (Flechas / WASD) | Pausa (Espacio / P / Esc) | Salir al Menú (Enter en Pausa)';
        pcControlsFooter.style.display = 'block';
    } else {
        if (controlsContainer) {
            controlsContainer.style.display = '';
        }
        if (pcControlsFooter) {
            pcControlsFooter.style.display = 'none';
        }
    }
}

document.addEventListener('keydown', (event) => {
    const keyMap = {
        'ArrowUp': 'ArrowUp',
        'w': 'ArrowUp',
        'W': 'ArrowUp',
        'ArrowDown': 'ArrowDown',
        's': 'ArrowDown',
        'S': 'ArrowDown',
        'ArrowLeft': 'ArrowLeft',
        'a': 'ArrowLeft',
        'A': 'ArrowLeft',
        'ArrowRight': 'ArrowRight',
        'd': 'ArrowRight',
        'D': 'ArrowRight'
    };

    const mappedKey = keyMap[event.key];
    const isInfoVisible = getComputedStyle(infoModal).display !== 'none';
    const isStartVisible = getComputedStyle(startModal).display !== 'none';

    if (isInfoVisible && event.key === 'Escape') {
        closeInfoModal();
        return;
    }

    if (mappedKey) {
        event.preventDefault();
        if (gameRunning && !gamePaused && !isInfoVisible) {
            changeDirection(mappedKey);
        } else if (!gameRunning && isStartVisible) {
            showCountdown(100, 'Normal (Medio)');
        }
    } else if (event.key === ' ' || event.key === 'Spacebar') {
        event.preventDefault();
        togglePause();
    } else if (event.key === 'Enter') {
        if (gameRunning && gamePaused) {
            event.preventDefault();
            exitGame();
        }
    } else if (event.key === 'p' || event.key === 'P' || (event.key === 'Escape' && !isInfoVisible)) {
        togglePause();
    }
});

document.querySelectorAll('.control-btn').forEach(button => {
    const direction = button.getAttribute('data-direction');
    const handleInput = (event) => {
        event.preventDefault();
        const isInfoVisible = getComputedStyle(infoModal).display !== 'none';
        const isStartVisible = getComputedStyle(startModal).display !== 'none';

        if (gameRunning && !gamePaused && !isInfoVisible) {
            changeDirection(direction);
        } else if (!gameRunning && isStartVisible) {
            showCountdown(100, 'Normal (Medio)');
        }
    };
    button.addEventListener('mousedown', handleInput);
    button.addEventListener('touchstart', handleInput);
});

document.querySelectorAll('.speed-btn').forEach(button => {
    button.addEventListener('click', (event) => {
        const speed = parseInt(event.currentTarget.getAttribute('data-speed'));
        const name = event.currentTarget.getAttribute('data-name');
        showCountdown(speed, name);
    });
});

pauseButton.addEventListener('click', togglePause);
resumeButton.addEventListener('click', togglePause);
exitButton.addEventListener('click', exitGame);
reviveBtn.addEventListener('click', () => {
    if (showingAd || reviveUsed) return;
    showingAd = true;
    reviveBtn.disabled = true;
    playAgainBtn.disabled = true;
    reviveMessage.textContent = '';
    window.AndroidBridge.showRewarded();
});
playAgainBtn.addEventListener('click', () => {
    gameOverModal.style.display = 'none';
    pauseButton.style.display = 'none';
    startModal.style.display = 'flex';
    drawGame();
});

document.getElementById('btnClasificatoria').addEventListener('click', () => {
    if (!navigator.onLine) {
        alert('Necesitas conexión a internet para ver la clasificación.');
        return;
    }
    if (IS_APP) {
        window.location.href = 'Records.html?from=game';
    } else {
        window.open(CLASIFICACION_URL, '_blank');
    }
});

btnInformacion.addEventListener('click', openInfoModal);
closeInfoBtn.addEventListener('click', closeInfoModal);

const btnSonido = document.getElementById('btnSonido');
function updateSoundButton() {
    const muted = SnakeAudio.isMuted();
    btnSonido.classList.toggle('muted', muted);
    btnSonido.setAttribute('aria-label', muted ? 'Activar sonido' : 'Silenciar sonido');
}
btnSonido.addEventListener('click', () => { SnakeAudio.toggleMute(); updateSoundButton(); });
updateSoundButton();

// Botones del menú de inicio (los de velocidad ya suenan al empezar la partida).
startModal.querySelectorAll('button:not(.speed-btn)').forEach(b => b.addEventListener('click', SnakeAudio.click));

window.resumeFromNative = function () {
    SnakeAudio.resume();
};

window.pauseFromNative = function () {
    SnakeAudio.pause();
    if (gameRunning && !gamePaused) togglePause();
};

window.addEventListener('DOMContentLoaded', () => {
    if (IS_APP) {
        document.querySelectorAll('.web-only').forEach(el => el.style.display = 'none');
        document.querySelectorAll('.app-only').forEach(el => el.style.display = 'block');
    }
    loadHighScore();
    setupResponsiveControls();
    drawGame();
    updatePendingLabel();
    retrySync();
});

window.addEventListener('resize', setupResponsiveControls);

// ---------- Abrir la app; si no está instalada, ir a Play Store ----------
const APP_PACKAGE = 'com.bikot.snake';
const btnAbrirApp = document.getElementById('btnAbrirApp');
if (btnAbrirApp && /Android/i.test(navigator.userAgent)) {
    const tienda = 'https://play.google.com/store/apps/details?id=' + APP_PACKAGE;
    btnAbrirApp.href = 'intent://abrir#Intent;scheme=bikotsnake;package=' + APP_PACKAGE +
        ';S.browser_fallback_url=' + encodeURIComponent(tienda) + ';end';
    btnAbrirApp.removeAttribute('target');
}
