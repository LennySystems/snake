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
		spareMs: MODES[mode].timerMs,    // spare time for the next apple
		timerMax: 0,                     // this apple's full time (route + spare)
		timerLeft: 0,
		walls: new Map(),        // "x,y" -> apples left to eat (Infinity = for good)
	};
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
	}
}

// Called when an apple is eaten.
function crumbleWalls() {
	state.walls.forEach((left, k) => {
		if (left === Infinity) return;
		if (left <= 1) state.walls.delete(k);
		else state.walls.set(k, left - 1);
	});
}

function step() {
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
	state.walls.forEach((left, k) => {
		const [x, y] = k.split(",").map(Number);
		// A crumbling wall shows its last apple by turning faint.
		ctx.globalAlpha = left === 1 ? .45 : 1;
		ctx.fillStyle = "#7a8394";
		ctx.fillRect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2);
	});
	ctx.globalAlpha = 1;
	if (state.apple) {
		ctx.fillStyle = "#e53935";
		ctx.beginPath();
		ctx.arc((state.apple[0] + .5) * CELL, (state.apple[1] + .5) * CELL, CELL * .4, 0, Math.PI * 2);
		ctx.fill();
		if (MODES[mode].timerMs) {
			// Countdown ring: the arc that is left is the time that is left.
			const f = Math.max(0, state.timerLeft / state.timerMax);
			ctx.strokeStyle = f > .5 ? "#ffcc4d" : f > .25 ? "#ff9800" : "#ff5252";
			ctx.lineWidth = 3;
			ctx.beginPath();
			ctx.arc((state.apple[0] + .5) * CELL, (state.apple[1] + .5) * CELL, CELL * .55,
			        -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2);
			ctx.stroke();
			ctx.lineWidth = 1;
		}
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
