"use strict";

// Every number chat can tune lives here, one block per mode.
// Apple timer = time to travel the shortest route to the apple + spare time.
// timerMs is the first apple's spare time (0 = no timer); each apple eaten takes shrinkMs off it, never below minMs.
// Tail walls: when the timer runs out, wallCells squares break off the tail and turn to wall.
// A wall goes away after wallApples more apples are eaten (missed apples don't count); 0 = it stays for good.
// edgeApples: false keeps apples off the outer ring of the board.
const MODES = {
	easy:   { tickMs: 120, timerMs: 0,    shrinkMs: 0,   minMs: 0,    wallCells: 0, wallApples: 0, edgeApples: false },
	normal: { tickMs: 110, timerMs: 4000, shrinkMs: 200, minMs: 1500, wallCells: 1, wallApples: 3, edgeApples: true },
	hard:   { tickMs: 90,  timerMs: 2000, shrinkMs: 150, minMs: 500,  wallCells: 3, wallApples: 0, edgeApples: true },
};
const MIN_LENGTH = 2;            // the tail never breaks below this many squares

const GRID = 20;                 // cells per side
const SIZE = 600;                // board size in drawing units; the canvas is scaled to the screen
const CELL = SIZE / GRID;
const canvas = document.getElementById("board");
const ctx = canvas.getContext("2d");

// Draw at the screen's real resolution, so the board stays sharp on a 4K screen too.
function fitCanvas() {
	const px = Math.round(canvas.getBoundingClientRect().width * (window.devicePixelRatio || 1));
	if (px > 0 && canvas.width !== px) { canvas.width = canvas.height = px; }
}
window.addEventListener("resize", fitCanvas);

const ui = {
	score: document.getElementById("score"),
	best:  document.getElementById("best"),
	msg:   document.getElementById("msg"),
	modes: document.querySelectorAll("#modes button"),
};

// Seeded random numbers, so a run can be replayed from its seed.
function rng(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6D2B79F5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const DIRS = {
	ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
	w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0],
};

let mode = localStorage.getItem("snake.mode") || "easy";
let state = null;

function newGame() {
	const mid = GRID >> 1;
	state = {
		snake: [[mid, mid], [mid - 1, mid], [mid - 2, mid]],   // head first
		dir: [1, 0],
		queue: [],               // turns pressed between ticks, applied one per tick
		apple: null,
		score: 0,
		running: false,
		paused: false,
		over: false,
		rand: rng(Date.now()),
		acc: 0,
		spareMs: MODES[mode].timerMs,    // spare time for the next apple
		timerMax: 0,                     // this apple's full time (route + spare)
		timerLeft: 0,
		walls: new Map(),        // "x,y" -> apples left to eat (Infinity = for good)
		prev: null,              // positions before the last tick, for smooth movement
	};
	state.prev = state.snake.map(p => p.slice());
	placeApple();
	updateHud();
}

function placeApple() {
	const dist = routeLengths();
	const onSnake = new Set(state.snake.map(([x, y]) => x + "," + y));
	// Only cells the head can reach around the walls, so no apple is ever walled in.
	let free = [];
	dist.forEach((d, k) => { if (!onSnake.has(k)) free.push(k); });
	if (!MODES[mode].edgeApples) {
		const inner = free.filter(k => {
			const [x, y] = k.split(",").map(Number);
			return x > 0 && y > 0 && x < GRID - 1 && y < GRID - 1;
		});
		if (inner.length) free = inner;      // the edge only when nothing else is left
	}
	const k = free.length ? free[Math.floor(state.rand() * free.length)] : null;
	state.apple = k && k.split(",").map(Number);
	if (state.apple && MODES[mode].timerMs) {
		state.timerMax = dist.get(k) * MODES[mode].tickMs + state.spareMs;
		state.timerLeft = state.timerMax;
	}
}

// Breadth-first search from the head around the walls: "x,y" -> steps to get there.
// The body is not an obstacle here, since it moves out of the way as the snake travels.
function routeLengths() {
	const [hx, hy] = state.snake[0];
	const dist = new Map([[hx + "," + hy, 0]]);
	const todo = [[hx, hy]];
	for (let i = 0; i < todo.length; i++) {
		const [x, y] = todo[i];
		const d = dist.get(x + "," + y);
		for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
			const nx = x + dx, ny = y + dy, nk = nx + "," + ny;
			if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID || dist.has(nk) || state.walls.has(nk)) continue;
			dist.set(nk, d + 1);
			todo.push([nx, ny]);
		}
	}
	return dist;
}

// Runs once per tick, so the timer counts game time, not wall-clock time.
function tickAppleTimer() {
	if (!MODES[mode].timerMs) return;
	state.timerLeft -= MODES[mode].tickMs;
	if (state.timerLeft <= 0) {
		breakTail();
		placeApple();
	}
}

function breakTail() {
	const m = MODES[mode];
	const n = Math.min(m.wallCells, state.snake.length - MIN_LENGTH);
	for (let i = 0; i < n; i++) {
		const [x, y] = state.snake.pop();
		state.walls.set(x + "," + y, m.wallApples || Infinity);
		burst(x, y, 10, ["#9aa3b5", "#6b7385"], 1.5);
	}
	if (n) fx.shake = Math.max(fx.shake, 4);
}

// Called when an apple is eaten.
function crumbleWalls() {
	state.walls.forEach((left, k) => {
		if (left === Infinity) return;
		if (left <= 1) {
			state.walls.delete(k);
			const [x, y] = k.split(",").map(Number);
			burst(x, y, 14, ["#9aa3b5", "#c4cad6", "#6b7385"], 2);
		} else state.walls.set(k, left - 1);
	});
}

function step() {
	state.prev = state.snake.map(p => p.slice());
	if (state.queue.length) state.dir = state.queue.shift();
	const [hx, hy] = state.snake[0];
	const nx = hx + state.dir[0], ny = hy + state.dir[1];
	const eats = state.apple && nx === state.apple[0] && ny === state.apple[1];
	// The tail moves away this tick unless we grow, so it is not an obstacle.
	const body = eats ? state.snake : state.snake.slice(0, -1);
	if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID || state.walls.has(nx + "," + ny) ||
	    body.some(([x, y]) => x === nx && y === ny)) {
		gameOver();
		return;
	}
	state.snake.unshift([nx, ny]);
	if (eats) {
		state.score++;
		burst(nx, ny, 18, ["#ff5252", "#ffcc4d", "#ff8a65"], 3);
		floaters.push({ x: (nx + .5) * CELL, y: ny * CELL, text: "+1", life: 1 });
		const m = MODES[mode];
		if (m.timerMs) state.spareMs = Math.max(m.minMs, state.spareMs - m.shrinkMs);
		crumbleWalls();
		placeApple();
	} else {
		state.snake.pop();
		tickAppleTimer();
	}
	updateHud();
}

function gameOver() {
	fx.shake = 12;
	fx.flash = 1;
	state.running = false;
	state.over = true;
	const key = "snake.best." + mode;
	if (state.score > (+localStorage.getItem(key) || 0)) localStorage.setItem(key, state.score);
	ui.msg.textContent = "Game over: " + state.score + ". Space to play again.";
	updateHud();
}

function updateHud() {
	ui.score.textContent = state.score;
	ui.best.textContent = +localStorage.getItem("snake.best." + mode) || 0;
	ui.modes.forEach(b => b.classList.toggle("on", b.dataset.mode === mode));
}

// ---------------------------------------------------------------------------
// Looks only: nothing below changes the game, so cosmetic randomness may use Math.random.

const fx = { shake: 0, flash: 0 };     // screen shake in units, red flash 0..1
let particles = [];                    // {x, y, vx, vy, life, color, size}
let floaters = [];                     // "+1" texts: {x, y, text, life}

function burst(cx, cy, n, colors, speed) {
	for (let i = 0; i < n; i++) {
		const a = Math.random() * Math.PI * 2, v = (.4 + Math.random()) * speed * 60;
		particles.push({ x: (cx + .5) * CELL, y: (cy + .5) * CELL, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
		                 life: 1, color: colors[i % colors.length], size: 2 + Math.random() * 3 });
	}
}

function updateEffects(sec) {
	particles = particles.filter(p => (p.life -= sec * 1.6) > 0);
	particles.forEach(p => { p.x += p.vx * sec; p.y += p.vy * sec; p.vy += 220 * sec; });
	floaters = floaters.filter(f => (f.life -= sec * 1.2) > 0);
	floaters.forEach(f => { f.y -= 40 * sec; });
	fx.shake = Math.max(0, fx.shake - sec * 40);
	fx.flash = Math.max(0, fx.flash - sec * 2.5);
}

const lerp = (a, b, t) => a + (b - a) * t;

// Where segment i is drawn this frame: between where it was and where it is.
function segmentAt(i, t) {
	const to = state.snake[i];
	const from = state.prev[i] || state.prev[state.prev.length - 1] || to;
	return [lerp(from[0], to[0], t), lerp(from[1], to[1], t)];
}

function drawBoard() {
	for (let y = 0; y < GRID; y++)
		for (let x = 0; x < GRID; x++) {
			ctx.fillStyle = (x + y) % 2 ? "#0e131c" : "#111724";
			ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
		}
}

function drawWalls() {
	state.walls.forEach((left, k) => {
		const [x, y] = k.split(",").map(Number);
		const px = x * CELL + 1, py = y * CELL + 1, w = CELL - 2;
		ctx.globalAlpha = left === 1 ? .55 : 1;
		ctx.fillStyle = "#6b7385";
		ctx.fillRect(px, py, w, w);
		ctx.fillStyle = "#8e97a9";                 // light top and left edge
		ctx.fillRect(px, py, w, 4); ctx.fillRect(px, py, 4, w);
		ctx.fillStyle = "#4a5160";                 // dark bottom and right edge
		ctx.fillRect(px, py + w - 4, w, 4); ctx.fillRect(px + w - 4, py, 4, w);
		if (left === 1) {                          // cracks: one more apple and it is gone
			ctx.strokeStyle = "#2b303a"; ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.moveTo(px + w * .2, py + w * .15); ctx.lineTo(px + w * .5, py + w * .5); ctx.lineTo(px + w * .35, py + w * .85);
			ctx.moveTo(px + w * .5, py + w * .5); ctx.lineTo(px + w * .85, py + w * .6);
			ctx.stroke(); ctx.lineWidth = 1;
		}
	});
	ctx.globalAlpha = 1;
}

function drawApple(now) {
	if (!state.apple) return;
	const cx = (state.apple[0] + .5) * CELL, cy = (state.apple[1] + .5) * CELL;
	const r = CELL * .36 * (1 + .06 * Math.sin(now / 180));
	const g = ctx.createRadialGradient(cx - r * .35, cy - r * .35, r * .1, cx, cy, r);
	g.addColorStop(0, "#ff8a80"); g.addColorStop(.5, "#e53935"); g.addColorStop(1, "#9b1c1c");
	ctx.fillStyle = g;
	ctx.beginPath(); ctx.arc(cx, cy + 1, r, 0, Math.PI * 2); ctx.fill();
	ctx.strokeStyle = "#6d4c2f"; ctx.lineWidth = 2.5;                       // stem
	ctx.beginPath(); ctx.moveTo(cx, cy - r * .7); ctx.lineTo(cx + 2, cy - r * 1.25); ctx.stroke();
	ctx.fillStyle = "#66bb6a";                                              // leaf
	ctx.beginPath(); ctx.ellipse(cx + 6, cy - r * 1.1, 5, 2.5, -.5, 0, Math.PI * 2); ctx.fill();
	ctx.fillStyle = "rgba(255,255,255,.55)";                                // shine
	ctx.beginPath(); ctx.arc(cx - r * .4, cy - r * .3, r * .18, 0, Math.PI * 2); ctx.fill();
	if (MODES[mode].timerMs) {
		// Countdown ring: the arc that is left is the time that is left.
		const f = Math.max(0, state.timerLeft / state.timerMax);
		ctx.strokeStyle = f > .5 ? "#ffcc4d" : f > .25 ? "#ff9800" : "#ff5252";
		ctx.lineWidth = 3;
		ctx.beginPath();
		ctx.arc(cx, cy, CELL * .58, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2);
		ctx.stroke();
	}
	ctx.lineWidth = 1;
}

// Catmull-Rom through the segment centres, so the body is one smooth curve.
function smoothPath(pts, perSeg) {
	const out = [];
	const P = i => pts[Math.max(0, Math.min(pts.length - 1, i))];
	for (let i = 0; i < pts.length - 1; i++)
		for (let j = 0; j < perSeg; j++) {
			const u = j / perSeg, u2 = u * u, u3 = u2 * u;
			const a = P(i - 1), b = P(i), c = P(i + 1), d = P(i + 2);
			out.push([0, 1].map(k => .5 * (2 * b[k] + (-a[k] + c[k]) * u + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u2 +
			                                   (-a[k] + 3 * b[k] - 3 * c[k] + d[k]) * u3)));
		}
	out.push(pts[pts.length - 1].slice());
	return out;
}

function drawSnake(t, now) {
	const pts = state.snake.map((_, i) => segmentAt(i, t)).map(([x, y]) => [(x + .5) * CELL, (y + .5) * CELL]);
	const path = smoothPath(pts, 6);
	const m = path.length;
	// Body width: full at the neck, tapering to a point at the tail.
	const width = j => Math.max(2, CELL * .72 * (1 - .85 * Math.pow(j / Math.max(1, m - 1), 1.6)));
	const left = [], right = [];
	for (let j = 0; j < m; j++) {
		const a = path[Math.max(0, j - 1)], b = path[Math.min(m - 1, j + 1)];
		let tx = b[0] - a[0], ty = b[1] - a[1];
		const len = Math.hypot(tx, ty) || 1;
		tx /= len; ty /= len;
		const w = width(j) / 2;
		left.push([path[j][0] - ty * w, path[j][1] + tx * w]);
		right.push([path[j][0] + ty * w, path[j][1] - tx * w]);
	}
	const outline = () => {
		ctx.beginPath();
		ctx.moveTo(left[0][0], left[0][1]);
		left.forEach(p => ctx.lineTo(p[0], p[1]));
		for (let j = m - 1; j >= 0; j--) ctx.lineTo(right[j][0], right[j][1]);
		ctx.closePath();
	};
	ctx.lineJoin = "round";
	outline();
	ctx.strokeStyle = "#1f4d24"; ctx.lineWidth = 4; ctx.stroke();       // cartoon outline
	ctx.fillStyle = "#5cbf4a"; ctx.fill();
	// Spots along the back, alternating sides.
	for (let j = 4; j < m - 3; j += 5) {
		const side = (j / 5) % 2 ? .22 : -.22, w = width(j);
		const [lx, ly] = left[j], [rx, ry] = right[j];
		ctx.fillStyle = "#3d8f34";
		ctx.beginPath();
		ctx.ellipse(lerp(lx, rx, .5 + side), lerp(ly, ry, .5 + side), w * .2, w * .14, 0, 0, Math.PI * 2);
		ctx.fill();
	}
	// Shine along the back.
	ctx.strokeStyle = "rgba(255,255,255,.22)"; ctx.lineCap = "round";
	for (let j = 0; j < m - 2; j++) {
		ctx.lineWidth = width(j) * .16;
		ctx.beginPath();
		ctx.moveTo(lerp(path[j][0], left[j][0], .45), lerp(path[j][1], left[j][1], .45));
		ctx.lineTo(lerp(path[j + 1][0], left[j + 1][0], .45), lerp(path[j + 1][1], left[j + 1][1], .45));
		ctx.stroke();
	}

	// Head: an oval pointing the way the neck runs, so it turns smoothly through corners.
	const [hx, hy] = path[0];
	const nk = path[Math.min(m - 1, 3)];
	let ang = Math.atan2(hy - nk[1], hx - nk[0]);
	if (m < 2 || (hx === nk[0] && hy === nk[1])) ang = Math.atan2(state.dir[1], state.dir[0]);
	ctx.save();
	ctx.translate(hx, hy);
	ctx.rotate(ang);
	// Tongue flicks out for a moment every few seconds.
	const flick = (now % 2600) < 260 && !state.over;
	if (flick) {
		ctx.strokeStyle = "#e53950"; ctx.lineWidth = 2.5; ctx.lineCap = "round";
		ctx.beginPath();
		ctx.moveTo(CELL * .45, 0); ctx.lineTo(CELL * .8, 0);
		ctx.lineTo(CELL * .95, -4); ctx.moveTo(CELL * .8, 0); ctx.lineTo(CELL * .95, 4);
		ctx.stroke();
	}
	ctx.beginPath();
	ctx.ellipse(CELL * .05, 0, CELL * .55, CELL * .44, 0, 0, Math.PI * 2);
	ctx.strokeStyle = "#1f4d24"; ctx.lineWidth = 4; ctx.stroke();
	const hg = ctx.createRadialGradient(-CELL * .05, -CELL * .15, 2, 0, 0, CELL * .55);
	hg.addColorStop(0, "#8fe07a"); hg.addColorStop(1, "#4fae3f");
	ctx.fillStyle = hg; ctx.fill();
	// Nostrils.
	ctx.fillStyle = "#1f4d24";
	for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(CELL * .45, s * 4, 1.6, 0, Math.PI * 2); ctx.fill(); }
	// Big cartoon eyes; they blink now and then.
	const blink = (now % 3700) < 120 && !state.over;
	for (const s of [-1, 1]) {
		const ex = CELL * .12, ey = s * CELL * .24;
		ctx.fillStyle = "#fff"; ctx.strokeStyle = "#1f4d24"; ctx.lineWidth = 2;
		ctx.beginPath(); ctx.ellipse(ex, ey, 7, blink ? 1.5 : 7, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
		if (blink) continue;
		if (state.over) {                                // dizzy X eyes after a crash
			ctx.strokeStyle = "#111"; ctx.lineWidth = 2;
			ctx.beginPath(); ctx.moveTo(ex - 3.5, ey - 3.5); ctx.lineTo(ex + 3.5, ey + 3.5);
			ctx.moveTo(ex + 3.5, ey - 3.5); ctx.lineTo(ex - 3.5, ey + 3.5); ctx.stroke();
			continue;
		}
		ctx.fillStyle = "#111";
		ctx.beginPath(); ctx.arc(ex + 2.5, ey, 3.8, 0, Math.PI * 2); ctx.fill();
		ctx.fillStyle = "#fff";
		ctx.beginPath(); ctx.arc(ex + 3.8, ey - 1.6, 1.4, 0, Math.PI * 2); ctx.fill();
	}
	ctx.restore();
	ctx.lineWidth = 1; ctx.lineCap = "butt";
}

function drawEffects() {
	particles.forEach(p => {
		ctx.globalAlpha = p.life; ctx.fillStyle = p.color;
		ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
	});
	ctx.font = "bold 20px system-ui, sans-serif"; ctx.textAlign = "center";
	floaters.forEach(f => { ctx.globalAlpha = f.life; ctx.fillStyle = "#ffcc4d"; ctx.fillText(f.text, f.x, f.y); });
	ctx.globalAlpha = 1;
}

function draw(now, t) {
	fitCanvas();
	const k = canvas.width / SIZE;
	const sx = (Math.random() - .5) * fx.shake, sy = (Math.random() - .5) * fx.shake;
	ctx.setTransform(k, 0, 0, k, sx * k, sy * k);
	drawBoard();
	drawWalls();
	drawApple(now);
	drawSnake(t, now);
	drawEffects();
	ctx.setTransform(k, 0, 0, k, 0, 0);
	const v = ctx.createRadialGradient(SIZE / 2, SIZE / 2, SIZE * .35, SIZE / 2, SIZE / 2, SIZE * .75);
	v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,.45)");
	ctx.fillStyle = v; ctx.fillRect(0, 0, SIZE, SIZE);                    // vignette
	if (fx.flash) { ctx.fillStyle = `rgba(229,57,53,${fx.flash * .35})`; ctx.fillRect(0, 0, SIZE, SIZE); }
}

function drawPaused() {
	ctx.fillStyle = "rgba(8,10,16,.6)";
	ctx.fillRect(0, 0, SIZE, SIZE);
	ctx.fillStyle = "#e8ecf2"; ctx.textAlign = "center";
	ctx.font = "bold 44px system-ui, sans-serif";
	ctx.fillText("Paused", SIZE / 2, SIZE / 2);
	ctx.font = "18px system-ui, sans-serif";
	ctx.fillText("P, Esc or Space to go on", SIZE / 2, SIZE / 2 + 34);
}

function setPaused(on) {
	if (!state.running || state.paused === on) return;
	state.paused = on;
	state.queue = [];            // turns pressed before the pause do not fire after it
	ui.msg.textContent = on ? "Paused." : "";
}

// Fixed-step loop: the game advances in whole ticks whatever the frame rate.
let last = performance.now();
function frame(now) {
	const dt = Math.min(now - last, 250);
	last = now;
	const tick = MODES[mode].tickMs;
	if (state.running && !state.paused) {
		state.acc += dt;
		while (state.acc >= tick && state.running) {
			state.acc -= tick;
			step();
		}
	}
	updateEffects(dt / 1000);
	draw(now, state.running ? state.acc / tick : 1);
	if (state.paused) drawPaused();
	requestAnimationFrame(frame);
}

document.addEventListener("keydown", e => {
	const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
	if (k === "p" || k === "Escape") {
		e.preventDefault();
		setPaused(!state.paused);
		return;
	}
	if (k === " ") {
		e.preventDefault();
		if (state.paused) { setPaused(false); return; }
		if (state.over) newGame();
		if (!state.running) { state.running = true; ui.msg.textContent = ""; }
		return;
	}
	const d = DIRS[k];
	if (!d || state.paused) return;
	e.preventDefault();
	// Compare with the last queued turn, so two quick presses cannot reverse into the neck.
	const prev = state.queue.length ? state.queue[state.queue.length - 1] : state.dir;
	if (d[0] === -prev[0] && d[1] === -prev[1]) return;
	if (d[0] === prev[0] && d[1] === prev[1]) return;
	if (state.queue.length < 3) state.queue.push(d);
	if (!state.running && !state.over) { state.running = true; ui.msg.textContent = ""; }
});

ui.modes.forEach(b => b.addEventListener("click", () => {
	mode = b.dataset.mode;
	localStorage.setItem("snake.mode", mode);
	b.blur();
	newGame();
	ui.msg.textContent = "Arrow keys or WASD to move. Space to start, P to pause.";
}));

// Pause by itself when the window loses focus, so a stray click elsewhere does not cost a run.
window.addEventListener("blur", () => setPaused(true));

newGame();
requestAnimationFrame(frame);
