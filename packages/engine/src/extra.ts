export function timeFactorOf(extraTime: 0 | 25 | 50 | 100): 1 | 1.25 | 1.5 | 2 {
  switch (extraTime) {
    case 0:
      return 1;
    case 25:
      return 1.25;
    case 50:
      return 1.5;
    case 100:
      return 2;
    default:
      throw new RangeError(`Unsupported extra time: ${String(extraTime)}`);
  }
}
