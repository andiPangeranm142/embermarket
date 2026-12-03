/** Toast that never throws outside the Reddit webview. */
import { showToast } from '@devvit/web/client';

export const notify = (message: string): void => {
  try {
    showToast(message);
  } catch {
    // Outside Reddit there is no toast surface; the UI already shows state.
  }
};
