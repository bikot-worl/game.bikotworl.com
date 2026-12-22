// Sonidos y música de fondo generados con Web Audio (sin archivos, funciona sin internet).
window.SnakeAudio = (function () {
    const AC = window.AudioContext || window.webkitAudioContext;
    const noop = () => {};
    if (!AC) return { turn: noop, start: noop, click: noop, pause: noop, resume: noop, toggleMute: () => false, isMuted: () => false };

    const MUSIC_VOLUME = 0.12;   // súbelo o bájalo a tu gusto
    const SFX_VOLUME = 0.5;
    const ctx = new AC();
    const music = ctx.createGain();
    const sfx = ctx.createGain();
    music.gain.value = MUSIC_VOLUME;
    sfx.gain.value = SFX_VOLUME;
    const master = ctx.createGain();   // silencia música y efectos a la vez
    let muted = localStorage.getItem('snakeMuted') === '1';
    master.gain.value = muted ? 0 : 1;
    master.connect(ctx.destination);
    music.connect(master);
    sfx.connect(master);

    function toggleMute() {
        muted = !muted;
        master.gain.value = muted ? 0 : 1;
        localStorage.setItem('snakeMuted', muted ? '1' : '0');
        return muted;
    }

    function tone(out, freq, at, dur, vol, type, attack, endFreq) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, at);
        if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, at + dur);
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(vol, at + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
        o.connect(g);
        g.connect(out);
        o.start(at);
        o.stop(at + dur + 0.05);
    }

    // Música tranquila: acordes suaves (Do, La m, Fa, Sol) con un arpegio lento.
    const CHORDS = [
        [130.81, 261.63, 329.63, 392.00],
        [110.00, 220.00, 261.63, 329.63],
        [87.31, 174.61, 220.00, 261.63],
        [98.00, 196.00, 246.94, 293.66]
    ];
    const PATTERN = [1, 2, 3, 2, 1, 3, 2, 3];
    const STEP = 0.48;           // segundos por nota
    let step = 0;
    let nextTime = 0;

    function schedule() {
        if (ctx.state !== 'running') return;
        if (nextTime < ctx.currentTime) nextTime = ctx.currentTime + 0.1;
        while (nextTime < ctx.currentTime + 1.5) {
            const chord = CHORDS[Math.floor(step / 8) % CHORDS.length];
            const i = step % 8;
            if (i === 0) {
                tone(music, chord[0], nextTime, STEP * 8, 0.5, 'sine', 0.6);
                tone(music, chord[1], nextTime, STEP * 8, 0.2, 'sine', 1.2);
            }
            tone(music, chord[PATTERN[i]] * 2, nextTime, STEP * 2.2, 0.22, 'triangle', 0.04);
            nextTime += STEP;
            step++;
        }
    }
    setInterval(schedule, 300);

    let paused = false;
    function unlock() {
        if (!paused && ctx.state !== 'running') ctx.resume().then(schedule).catch(noop);
    }
    function pause() { paused = true; ctx.suspend().catch(noop); }
    function resume() { paused = false; unlock(); }

    // En la app arranca solo; en el navegador, con el primer toque o tecla.
    ['pointerdown', 'touchstart', 'keydown'].forEach((e) => document.addEventListener(e, unlock, true));
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); else resume(); });
    unlock();

    function play(fn) { unlock(); fn(ctx.currentTime + 0.01); }

    return {
        // Cambio de dirección de la serpiente
        turn: () => play((t) => tone(sfx, 420, t, 0.09, 0.25, 'square', 0.005, 680)),
        // Botones de velocidad (empezar partida)
        start: () => play((t) => [523.25, 659.25, 783.99].forEach(
            (f, i) => tone(sfx, f, t + i * 0.08, 0.22, 0.5, 'triangle', 0.01))),
        // Otros botones del menú de inicio
        click: () => play((t) => tone(sfx, 600, t, 0.08, 0.5, 'sine', 0.005, 450)),
        toggleMute: toggleMute,
        isMuted: () => muted,
        pause: pause,
        resume: resume
    };
})();
