/** Runs each task once every task given before it has finished, whether it succeeded or failed. */
export function oneAtATime(): <T>(task: () => Promise<T>) => Promise<T> {
  let previous: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const turn = previous.then(task);
    previous = turn.catch(() => undefined);
    return turn;
  };
}
