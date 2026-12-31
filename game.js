"use strict";

// Every number chat can tune lives here, one block per mode.
// Normal and Hard twists (apple timer, tail walls) come next; the fields are here so the tuning has one home.
const MODES = {
	easy:   { tickMs: 120, appleTimerTicks: 0,  tailWalls: false },
	normal: { tickMs: 110, appleTimerTicks: 0,  tailWalls: false },
	hard:   { tickMs: 90,  appleTimerTicks: 0,  tailWalls: false },
};

const GRID = 20;                 // cells per side
const canvas = document.getElementById("board");
const ctx = canvas.getContext("2d");
const CELL = canvas.width / GRID;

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
		over: false,
		rand: rng(Date.now()),
		acc: 0,
	};
	placeApple();
	updateHud();
}

function placeApple() {
	const taken = new Set(state.snake.map(([x, y]) => x + "," + y));
	const free = [];
	for (let y = 0; y < GRID; y++)
		for (let x = 0; x < GRID; x++)
			if (!taken.has(x + "," + y)) free.push([x, y]);
	state.apple = free.length ? free[Math.floor(state.rand() * free.length)] : null;
}

function step() {
	if (state.queue.length) state.dir = state.queue.shift();
	const [hx, hy] = state.snake[0];
	const nx = hx + state.dir[0], ny = hy + state.dir[1];
	const eats = state.apple && nx === state.apple[0] && ny === state.apple[1];
	// The tail moves away this tick unless we grow, so it is not an obstacle.
	const body = eats ? state.snake : state.snake.slice(0, -1);
	if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID || body.some(([x, y]) => x === nx && y === ny)) {
		gameOver();
		return;
	}
	state.snake.unshift([nx, ny]);
	if (eats) {
		state.score++;
		placeApple();
	} else {
		state.snake.pop();
	}
	updateHud();
}

function gameOver() {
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

function draw() {
	ctx.fillStyle = "#0b0e14";
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.strokeStyle = "#151b26";
	for (let i = 1; i < GRID; i++) {
		ctx.beginPath(); ctx.moveTo(i * CELL, 0); ctx.lineTo(i * CELL, canvas.height); ctx.stroke();
		ctx.beginPath(); ctx.moveTo(0, i * CELL); ctx.lineTo(canvas.width, i * CELL); ctx.stroke();
	}
	if (state.apple) {
		ctx.fillStyle = "#e53935";
		ctx.beginPath();
		ctx.arc((state.apple[0] + .5) * CELL, (state.apple[1] + .5) * CELL, CELL * .4, 0, Math.PI * 2);
		ctx.fill();
	}
	state.snake.forEach(([x, y], i) => {
		ctx.fillStyle = i === 0 ? "#8bd17c" : "#4caf50";
		ctx.fillRect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2);
	});
}

// Fixed-step loop: the game advances in whole ticks whatever the frame rate.
let last = performance.now();
function frame(now) {
	const dt = Math.min(now - last, 250);
	last = now;
	if (state.running) {
		state.acc += dt;
		const tick = MODES[mode].tickMs;
		while (state.acc >= tick && state.running) {
			state.acc -= tick;
			step();
		}
	}
	draw();
	requestAnimationFrame(frame);
}

document.addEventListener("keydown", e => {
	const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
	if (k === " ") {
		e.preventDefault();
		if (state.over) newGame();
		if (!state.running) { state.running = true; ui.msg.textContent = ""; }
		return;
	}
	const d = DIRS[k];
	if (!d) return;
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
	ui.msg.textContent = "Arrow keys or WASD to move. Space to start.";
}));

newGame();
requestAnimationFrame(frame);
