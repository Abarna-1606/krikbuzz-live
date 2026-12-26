export const bucketOf = r => r <= 5 ? '0-5' : r <= 10 ? '6-10' : '11+';
const ORDER = ['0-5', '6-10', '11+'];
// 10 for the right bucket, 3 for a neighbouring one
export const points = (guess, actual) => [10, 3, 0][Math.abs(ORDER.indexOf(guess) - ORDER.indexOf(actual))];
export function nextScore(s, d) {
  const legal = d.extra !== 'wide' && d.extra !== 'noball';
  const runs = s.runs + d.runs + d.extraRuns, balls = s.balls + (legal ? 1 : 0);
  return { runs, balls, wickets: s.wickets + (d.wicket ? 1 : 0),
    overs: `${Math.floor(balls / 6)}.${balls % 6}`, runRate: balls ? +(runs * 6 / balls).toFixed(2) : 0 };
}
