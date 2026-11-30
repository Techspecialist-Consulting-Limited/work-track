/**
 * Every notification in WorkTrack: a card at the centre of the screen, one at a time.
 * Any client component calls notify() or ask(); NotificationHost, mounted once, shows them.
 */
export type Tone = "success" | "error" | "warning" | "info";

export interface Notice {
  id: number;
  tone: Tone;
  title: string;
  message: string;
  /** A question waits for an answer; without these the card only informs. */
  confirm?: { label: string; cancel: string; answer: (yes: boolean) => void };
}

const TITLES: Record<Tone, string> = { success: "Done", error: "That didn’t work", warning: "Check this", info: "Please note" };

let queue: Notice[] = [];
let next = 0;
const listeners = new Set<() => void>();
const publish = (changed: Notice[]) => {
  queue = changed;
  for (const listener of listeners) listener();
};

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const currentNotice = (): Notice | null => queue[0] ?? null;

export function notify(message: string, tone: Tone = "success", title = TITLES[tone]) {
  // The same thing said twice in a row is shown once.
  if (queue.some((n) => !n.confirm && n.message === message && n.tone === tone)) return;
  publish([...queue, { id: ++next, tone, title, message }]);
}

export function ask(question: { title: string; message: string; confirm: string; cancel?: string; tone?: Tone }): Promise<boolean> {
  return new Promise((answer) => {
    publish([
      ...queue,
      {
        id: ++next,
        tone: question.tone ?? "warning",
        title: question.title,
        message: question.message,
        confirm: { label: question.confirm, cancel: question.cancel ?? "Cancel", answer },
      },
    ]);
  });
}

export function dismiss(id: number, yes = false) {
  const found = queue.find((n) => n.id === id);
  if (!found) return;
  publish(queue.filter((n) => n.id !== id));
  found.confirm?.answer(yes);
}
