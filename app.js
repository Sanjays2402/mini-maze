const $ = id => document.getElementById(id);
const canvas = $('maze');
const ctx = canvas.getContext('2d');

let cols = 25, rows = 25;
let cellSize = 24;
let grid = [];
let solving = false;
let solveTimer = null;

// wall bits: N=1, E=2, S=4, W=8. walls=15 means fully walled.
function resize(){
  const r = canvas.parentElement.getBoundingClientRect();
  const w = r.width - 280, h = r.height - 65;
  canvas.width = w * devicePixelRatio;
  canvas.height = h * devicePixelRatio;
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  ctx.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0);
  cellSize = Math.min(w / cols, h / rows);
  draw();
}
window.addEventListener('resize', resize);

function initGrid(n){
  cols = rows = n;
  grid = Array.from({length:rows}, (_,y) =>
    Array.from({length:cols}, (_,x) => ({x,y,walls:15,visited:false,state:null}))
  );
}

function neighbors(c){
  const dirs = [
    {dx:0, dy:-1, wall:1, opp:4},   // N
    {dx:1, dy:0,  wall:2, opp:8},   // E
    {dx:0, dy:1,  wall:4, opp:1},   // S
    {dx:-1, dy:0, wall:8, opp:2},   // W
  ];
  return dirs.map(d => {
    const nx = c.x + d.dx, ny = c.y + d.dy;
    if(nx<0||ny<0||nx>=cols||ny>=rows) return null;
    return {cell:grid[ny][nx], ...d};
  }).filter(Boolean);
}

function removeWall(a, n){ a.walls &= ~n.wall; n.cell.walls &= ~n.opp; }

// ── Generators
function genDFS(){
  const stack = [grid[0][0]]; grid[0][0].visited = true;
  while(stack.length){
    const c = stack[stack.length-1];
    const unvisited = neighbors(c).filter(n => !n.cell.visited);
    if(!unvisited.length){ stack.pop(); continue; }
    const n = unvisited[Math.floor(Math.random()*unvisited.length)];
    removeWall(c,n); n.cell.visited = true; stack.push(n.cell);
  }
}
function genPrim(){
  const start = grid[0][0]; start.visited = true;
  const walls = neighbors(start);
  while(walls.length){
    const i = Math.floor(Math.random()*walls.length);
    const w = walls[i]; walls.splice(i,1);
    // find source cell (unvisited neighbor that could connect)
    if(w.cell.visited) continue;
    // find any visited neighbor of w.cell to connect to
    const visitedNbs = neighbors(w.cell).filter(n => n.cell.visited);
    if(!visitedNbs.length) continue;
    const from = visitedNbs[Math.floor(Math.random()*visitedNbs.length)];
    removeWall(w.cell, from);
    w.cell.visited = true;
    walls.push(...neighbors(w.cell).filter(n => !n.cell.visited));
  }
}
function genKruskal(){
  const parent = new Map();
  const find = x => parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x));
  const union = (a,b) => parent.set(find(a), find(b));
  // init: each cell is own set
  for(const row of grid) for(const c of row){ parent.set(c, c); c.visited = true; }
  // collect all inner walls
  const edges = [];
  for(let y=0;y<rows;y++) for(let x=0;x<cols;x++){
    if(x<cols-1) edges.push({a:grid[y][x], b:grid[y][x+1], dir:'E'});
    if(y<rows-1) edges.push({a:grid[y][x], b:grid[y+1][x], dir:'S'});
  }
  edges.sort(()=>Math.random()-.5);
  for(const e of edges){
    if(find(e.a) !== find(e.b)){
      if(e.dir==='E'){ e.a.walls &= ~2; e.b.walls &= ~8; }
      else { e.a.walls &= ~4; e.b.walls &= ~1; }
      union(e.a, e.b);
    }
  }
}

function generate(){
  stopSolve();
  const n = +$('size').value;
  initGrid(n);
  const algo = $('gen-algo').value;
  if(algo==='dfs') genDFS();
  else if(algo==='prim') genPrim();
  else genKruskal();
  // reset visit state for solving
  for(const row of grid) for(const c of row){ c.visited=false; c.state=null; }
  $('stat-cells').textContent = cols*rows;
  $('stat-visited').textContent = 0;
  $('stat-path').textContent = '—';
  resize();
}

// ── Solvers (step generators so we can animate)
function* solveBFS(){
  const start = grid[0][0], end = grid[rows-1][cols-1];
  const came = new Map();
  const q = [start];
  start.state = 'frontier'; yield;
  while(q.length){
    const c = q.shift();
    if(c === end){ yield* tracePath(came, c); return; }
    c.state = 'visit';
    for(const n of walkableNeighbors(c)){
      if(!came.has(n) && n !== start){
        came.set(n, c);
        n.state = 'frontier';
        q.push(n);
      }
    }
    yield;
  }
}
function* solveDFS(){
  const start = grid[0][0], end = grid[rows-1][cols-1];
  const came = new Map();
  const stack = [start]; start.state = 'frontier';
  yield;
  while(stack.length){
    const c = stack.pop();
    if(c === end){ yield* tracePath(came, c); return; }
    c.state = 'visit';
    for(const n of walkableNeighbors(c)){
      if(!came.has(n) && n !== start){
        came.set(n, c); n.state='frontier'; stack.push(n);
      }
    }
    yield;
  }
}
function* solveAStar(){
  const start = grid[0][0], end = grid[rows-1][cols-1];
  const came = new Map();
  const g = new Map([[start, 0]]);
  const f = new Map([[start, heur(start,end)]]);
  const open = [start];
  start.state = 'frontier';
  while(open.length){
    open.sort((a,b) => (f.get(a)||Infinity) - (f.get(b)||Infinity));
    const c = open.shift();
    if(c === end){ yield* tracePath(came, c); return; }
    c.state = 'visit';
    for(const n of walkableNeighbors(c)){
      const tg = (g.get(c)||0) + 1;
      if(tg < (g.get(n) ?? Infinity)){
        came.set(n, c); g.set(n, tg); f.set(n, tg + heur(n, end));
        if(!open.includes(n)){ open.push(n); n.state='frontier'; }
      }
    }
    yield;
  }
}
function heur(a,b){ return Math.abs(a.x-b.x) + Math.abs(a.y-b.y); }
function walkableNeighbors(c){
  const r = [];
  if(!(c.walls & 1) && c.y>0) r.push(grid[c.y-1][c.x]);
  if(!(c.walls & 2) && c.x<cols-1) r.push(grid[c.y][c.x+1]);
  if(!(c.walls & 4) && c.y<rows-1) r.push(grid[c.y+1][c.x]);
  if(!(c.walls & 8) && c.x>0) r.push(grid[c.y][c.x-1]);
  return r;
}
function* tracePath(came, end){
  let c = end; const path = [c];
  while(came.has(c)){ c = came.get(c); path.unshift(c); }
  $('stat-path').textContent = path.length;
  for(const p of path){ p.state = 'path'; yield; }
}

function solve(){
  if(solving) return;
  for(const row of grid) for(const c of row){ c.state = null; }
  const algo = $('solve-algo').value;
  const gen = algo==='astar' ? solveAStar() : algo==='bfs' ? solveBFS() : solveDFS();
  solving = true;
  const step = () => {
    if(!solving) return;
    const speed = +$('speed').value;
    const iters = Math.max(1, Math.floor(speed / 10));
    for(let i=0;i<iters;i++){
      const r = gen.next();
      if(r.done){ solving = false; draw(); return; }
    }
    updateVisited();
    draw();
    solveTimer = setTimeout(step, 101 - speed);
  };
  step();
}
function stopSolve(){
  solving = false;
  if(solveTimer) clearTimeout(solveTimer);
}
function updateVisited(){
  let v = 0; for(const row of grid) for(const c of row) if(c.state) v++;
  $('stat-visited').textContent = v;
}

// ── Draw
function draw(){
  const pad = 4;
  const ox = (canvas.width/devicePixelRatio - cols*cellSize)/2;
  const oy = (canvas.height/devicePixelRatio - rows*cellSize)/2;
  ctx.fillStyle = '#0a0a0b';
  ctx.fillRect(0,0,canvas.width,canvas.height);

  for(let y=0;y<rows;y++) for(let x=0;x<cols;x++){
    const c = grid[y][x];
    const px = ox + x*cellSize, py = oy + y*cellSize;
    // fill by state
    let fill = null;
    if(x===0 && y===0) fill = '#10b981';
    else if(x===cols-1 && y===rows-1) fill = '#ef4444';
    else if(c.state === 'path') fill = '#fbbf24';
    else if(c.state === 'visit') fill = 'rgba(59,130,246,0.25)';
    else if(c.state === 'frontier') fill = 'rgba(245,158,11,0.35)';
    if(fill){ ctx.fillStyle = fill; ctx.fillRect(px, py, cellSize, cellSize); }
  }

  // walls
  ctx.strokeStyle = '#f4f4f5';
  ctx.lineWidth = Math.max(1, cellSize/18);
  ctx.lineCap = 'square';
  ctx.beginPath();
  for(let y=0;y<rows;y++) for(let x=0;x<cols;x++){
    const c = grid[y][x];
    const px = ox + x*cellSize, py = oy + y*cellSize;
    if(c.walls & 1){ ctx.moveTo(px, py); ctx.lineTo(px+cellSize, py); }
    if(c.walls & 2){ ctx.moveTo(px+cellSize, py); ctx.lineTo(px+cellSize, py+cellSize); }
    if(c.walls & 4){ ctx.moveTo(px, py+cellSize); ctx.lineTo(px+cellSize, py+cellSize); }
    if(c.walls & 8){ ctx.moveTo(px, py); ctx.lineTo(px, py+cellSize); }
  }
  ctx.stroke();
}

// ── UI
$('size').oninput = e => $('size-v').textContent = e.target.value;
$('speed').oninput = e => $('speed-v').textContent = e.target.value;
$('gen').onclick = generate;
$('solve').onclick = solve;
$('stop').onclick = stopSolve;

// init
generate();
