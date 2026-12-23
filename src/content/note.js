// The one-line note Scout leaves where it folded something away: a quiet
// capsule that reads on light and dark pages alike, and says what was hidden
// and why. Clicking it brings the thing back.
import { rangerNode } from '../shared/mark.js';
import { UI } from './ui.js';

// A note dropped into a flex or grid row must not stretch to the row's height:
// its label would sit centered, far below the window.
export const NOTE_CSS = `
  .scout-note { all: initial; box-sizing: border-box; display: flex; align-items: center; gap: 7px;
    width: fit-content; max-width: 100%; height: fit-content; flex: none; align-self: flex-start; justify-self: start; position: relative; z-index: 1; margin: 6px 0 12px; padding: 5px 11px 5px 8px; cursor: pointer;
    border-radius: 999px; border: 1px solid rgba(120, 120, 125, .28); background: rgba(120, 120, 125, .07);
    font: 600 11.5px/1.35 -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    letter-spacing: .2px; color: #78787d; -webkit-font-smoothing: antialiased;
    transition: border-color .2s cubic-bezier(.22, .8, .3, 1), color .2s cubic-bezier(.22, .8, .3, 1); }
  .scout-note:hover { border-color: rgba(26, 115, 232, .55); }
  .scout-note:active { opacity: .75; }
  .scout-note:focus-visible { outline: 2px solid ${UI.blue}; outline-offset: 3px; }
  .scout-note svg { all: initial; flex: none; width: 14px; height: 14px; }
  .scout-note svg path { fill: #78787d; stroke: none; }
  .scout-note-why { all: initial; font: inherit; letter-spacing: inherit; color: inherit; min-width: 0; overflow: hidden;
    text-overflow: ellipsis; white-space: nowrap; }
  .scout-note-show { all: initial; font: inherit; font-weight: 700; letter-spacing: inherit; color: ${UI.blue}; flex: none; }`;

// Returns a note for `block`; the caller inserts it and marks the block hidden.
export function makeNote(className, why, onShow) {
  const note = document.createElement('button');
  note.type = 'button';
  note.className = `scout-note ${className}`;
  note.setAttribute('aria-label', `${why}. Show it.`);
  // Built node by node: some pages enforce Trusted Types on innerHTML.
  const svg = rangerNode('');
  note.append(svg);
  const text = document.createElement('span');
  text.className = 'scout-note-why';
  text.textContent = why;
  const show = document.createElement('span');
  show.className = 'scout-note-show';
  show.textContent = 'Show';
  note.append(text, show);
  note.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onShow();
    note.remove();
  });
  return note;
}
