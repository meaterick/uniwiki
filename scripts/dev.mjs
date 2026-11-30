#!/usr/bin/env node
// 개발 서버 두 개(API :3000, 화면 :5173)를 함께 띄운다. 브라우저는 http://localhost:5173
import { spawn } from 'node:child_process';

const procs = [
  ['api', ['run', 'dev', '-w', 'server']],
  ['web', ['run', 'dev', '-w', 'web']],
].map(([name, args]) => {
  const child = spawn('npm', args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const prefix = (chunk) => chunk.toString().split('\n').filter(Boolean).map((line) => `[${name}] ${line}`).join('\n');
  child.stdout.on('data', (chunk) => console.log(prefix(chunk)));
  child.stderr.on('data', (chunk) => console.error(prefix(chunk)));
  child.on('exit', (code) => {
    console.log(`[${name}] 종료(${code})`);
    procs.forEach((p) => p.kill());
    process.exit(code ?? 0);
  });
  return child;
});
process.on('SIGINT', () => procs.forEach((p) => p.kill('SIGINT')));
