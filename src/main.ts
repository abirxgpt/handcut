import './style.css';
import { App } from './app';

const app = new App();
Object.assign(window, { handcut: app }); // for the browser tests, and for anyone who opens the console to look around
app.boot().catch((error) => {
  console.error(error);
  const note = document.querySelector('#obi-note');
  if (note) {
    note.textContent = error instanceof Error ? error.message : 'Something went wrong while starting.';
    note.classList.add('bad');
  }
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => undefined));
}
