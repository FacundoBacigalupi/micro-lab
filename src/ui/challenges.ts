import { CHALLENGES, TUTORIAL, check, type Challenge } from '../engine/challenges';
import type { Circuit } from '../engine/types';
import { language, t } from './i18n';
import { notify } from './notify';
import * as store from './store';

const DONE_KEY = 'micro-lab.challenges-done';

function solved(): Set<string> {
  return new Set<string>(store.readStrings(DONE_KEY));
}

const say = (text: { es: string; en: string }) => text[language];

let bar: HTMLElement | null = null;
let dialog: HTMLElement | null = null;
/** Closes the window that is open, taking its key listener with it. */
let closeDialog: (() => void) | null = null;

/** Closes the bar of the challenge being worked on. */
export function leaveChallenge(): void {
  bar?.remove();
  bar = null;
}

/** Shows the goal of a challenge with a button to check the circuit that `circuit()` returns. */
function begin(challenge: Challenge, circuit: () => Circuit, load: (challenge: Challenge) => void): void {
  leaveChallenge();
  if (challenge.start) load(challenge);
  bar = document.createElement('div');
  bar.id = 'challenge-bar';
  const info = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = say(challenge.title);
  const goal = document.createElement('p');
  goal.textContent = say(challenge.goal);
  const pins = document.createElement('p');
  pins.textContent = `${t('challengeInputs', { names: challenge.inputs.join(', ') })} · ${t('challengeOutputs', { names: challenge.outputs.join(', ') })}`;
  const result = document.createElement('p');
  const hint = document.createElement('p');
  hint.textContent = challenge.hint ? say(challenge.hint) : '';
  info.append(title, goal, hint, pins, result);
  const verify = document.createElement('button');
  verify.textContent = t('challengeCheck');
  const leave = document.createElement('button');
  leave.textContent = t('challengeLeave');
  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(verify, leave);
  bar.append(info, actions);
  leave.addEventListener('click', leaveChallenge);
  verify.addEventListener('click', () => {
    const verdict = check(challenge, circuit(), store.resolve);
    result.className = verdict.ok ? '' : 'bad';
    if (verdict.ok) {
      const done = solved().add(challenge.id);
      store.safeSet(DONE_KEY, JSON.stringify([...done]));
      result.textContent = '';
      notify(t('challengeDone', { name: say(challenge.title) }));
      leaveChallenge();
      const next = TUTORIAL[TUTORIAL.indexOf(challenge) + 1];
      if (challenge.after) notify(say(challenge.after));
      if (next) begin(next, circuit, load);
      return;
    }
    const bits = (list: (number | null)[]) => list.map((v) => v ?? '-').join('');
    result.textContent =
      verdict.problem === 'inputs' ? t('challengeNeedInputs', { expected: verdict.expected!, found: verdict.found! })
      : verdict.problem === 'outputs' ? t('challengeNeedOutputs', { expected: verdict.expected!, found: verdict.found! })
      : verdict.problem === 'size' ? t('challengeSize', { expected: verdict.expected!, found: verdict.found! })
      : verdict.problem === 'parts' ? t('challengeParts', { type: verdict.type!.toUpperCase() })
      : t('challengeWrong', { inputs: bits(verdict.row!.inputs), expected: bits(verdict.row!.expected), got: bits(verdict.row!.got) });
  });
  document.body.append(bar);
}

/** The window with the list of challenges. */
export function openChallenges(circuit: () => Circuit, load: (challenge: Challenge) => void): void {
  closeDialog?.();
  dialog = document.createElement('div');
  dialog.className = 'quick';
  dialog.innerHTML = `<div class="quick-box ext"><header><strong></strong><button class="icon close"></button></header><div class="ext-list"></div></div>`;
  const box = dialog;
  box.querySelector('strong')!.textContent = t('challenges');
  const list = box.querySelector<HTMLElement>('.ext-list')!;
  const close = () => {
    window.removeEventListener('keydown', onKey, true);
    box.remove();
    dialog = null;
    closeDialog = null;
  };
  closeDialog = close;
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  };
  const x = box.querySelector<HTMLElement>('.close')!;
  x.textContent = '✕';
  x.addEventListener('click', close);
  box.addEventListener('pointerdown', (event) => event.target === box && close());
  window.addEventListener('keydown', onKey, true);
  const done = solved();
  for (const group of ['tutorial', 'fix', 'nand', 'table', 'memory'] as const) {
    const heading = document.createElement('p');
    heading.className = 'ch-group';
    heading.textContent = t(group === 'tutorial' ? 'challengeTutorial' : group === 'nand' ? 'challengeNand' : group === 'memory' ? 'challengeMemory' : group === 'fix' ? 'challengeFix' : 'challengeTable');
    list.append(heading);
    for (const challenge of group === 'tutorial' ? TUTORIAL : CHALLENGES.filter((c) => c.group === group)) {
      const card = document.createElement('div');
      card.className = 'ext-card' + (done.has(challenge.id) ? ' solved' : '');
      const info = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = say(challenge.title);
      const badge = document.createElement('small');
      badge.textContent = done.has(challenge.id) ? t('challengeSolved') : '';
      const about = document.createElement('p');
      about.textContent = say(challenge.goal);
      info.append(title, badge, about);
      const start = document.createElement('button');
      start.textContent = t('challengeStart');
      start.addEventListener('click', () => {
        close();
        begin(challenge, circuit, load);
      });
      card.append(info, start);
      list.append(card);
    }
  }
  document.body.append(box);
}
