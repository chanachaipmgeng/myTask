#!/usr/bin/env node
/**
 * Keeps user-visible wording consistent (see AGENTS.md "Wording UI").
 * Scans src/app templates, and Thai string literals in .ts files, for terms the UI no longer uses.
 * Usage: node scripts/check-ui-terms.mjs   (exit 1 when something is found)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const SRC = join(ROOT, 'src', 'app');

/** [pattern, what to write instead] */
const RULES = [
  [/ซิงค์/g, 'ซิงก์'],
  [/\bOpenProject\b/g, 'myProject (ชื่อระบบที่ผู้ใช้เห็น)'],
  [/อุทธรณ์/g, 'ขอทบทวนคะแนน'],
  [/ค็อกพิท|ห้องบัญชาการ/g, 'ภาพรวมทุกสายงาน'],
  [/แบ็กล็อก|งานรอจัด/g, 'งานรอเริ่ม'],
  [/360°/g, 'ดูรายละเอียด (ชื่อปุ่มเปิดรายละเอียดใบงานชื่อเดียว)'],
  [/API สด/g, 'ออนไลน์'],
  [/\((Board|Discipline|Work Category|Story points)\)/g, 'คำไทยคำเดียว ไม่วงเล็บอังกฤษซ้ำ'],
  [/\bHEALTHY\b/g, 'ป้ายสถานะภาษาไทย'],
];

const THAI = /[฀-๿]/;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith('.html') || (p.endsWith('.ts') && !p.endsWith('.spec.ts'))) yield p;
  }
}

/** Visible text of a template: element text and plain string attributes, not bindings or code. */
function visibleChunks(file, text) {
  if (file.endsWith('.html')) {
    return text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, '')).split(/\r?\n/).map((line, i) => ({ line: i + 1, text: line.replace(/@(if|for|else|switch|case)\b.*?\{/g, '').replace(/\[[\w.-]+\]="[^"]*"|\([\w.-]+\)="[^"]*"/g, '') }));
  }
  // .ts: only string literals that contain Thai, i.e. messages meant for people.
  const out = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const m of line.matchAll(/(['`])((?:\\.|(?!\1).)*)\1/g)) {
      if (THAI.test(m[2])) out.push({ line: i + 1, text: m[2] });
    }
  });
  return out;
}

let problems = 0;
for (const file of walk(SRC)) {
  const text = readFileSync(file, 'utf8');
  for (const chunk of visibleChunks(file, text)) {
    for (const [re, instead] of RULES) {
      re.lastIndex = 0;
      if (re.test(chunk.text)) {
        problems++;
        console.log(`${relative(ROOT, file)}:${chunk.line}  "${chunk.text.trim().slice(0, 90)}"  → ใช้ ${instead}`);
      }
    }
  }
}

if (problems) {
  console.log(`\n${problems} จุดที่ใช้คำไม่ตรงคู่มือ`);
  process.exit(1);
}
console.log('ui terms ok');
