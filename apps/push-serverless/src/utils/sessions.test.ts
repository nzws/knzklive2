import { expect, test, vi } from 'vitest';
import type { Encoder } from '../services/encoder';
import { rejectSession, sessions, waitForClosing } from './sessions';

vi.mock('../services/encoder', () => ({}));
vi.mock('../services/srs-api', () => ({
  kickoffClient: () => Promise.resolve()
}));

const addSession = (cleanup: () => Promise<void>) =>
  sessions.set(1, {
    clientId: 'client',
    encoder: { cleanup } as Encoder,
    internalToken: 'token'
  });

test('接続が続けて置き換わっても、前の後片付けをすべて待つ', async () => {
  let finishFirst = () => {};
  const first = new Promise<void>(resolve => {
    finishFirst = resolve;
  });
  addSession(() => first);
  void rejectSession(1);
  addSession(() => Promise.resolve());
  void rejectSession(1);

  const onClosed = vi.fn();
  const waiting = waitForClosing(1).then(onClosed);
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(onClosed).not.toHaveBeenCalled();

  finishFirst();
  await waiting;
  expect(onClosed).toHaveBeenCalled();
});

test('後片付けがなければ待たない', async () => {
  await expect(waitForClosing(2)).resolves.toBeUndefined();
});
