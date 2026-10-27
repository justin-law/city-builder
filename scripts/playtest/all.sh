#!/usr/bin/env bash
# The full playtest: the whole cast together joining on different days, then
# every persona alone in its own region, four runs at a time. Then the report.
# Each run writes partial results every real day, so a run cut short still counts.
#   bash scripts/playtest/all.sh [days] [seed]
set -u
DAYS=${1:-7}; SEED=${2:-1}
cd "$(dirname "$0")/../.."
run() { node --import tsx scripts/playtest/run.mts "$@" > "playtest-out/log-$(echo "$*" | tr ' -' '__').txt" 2>&1; }
mkdir -p playtest-out
run --mode shared --stagger --days "$DAYS" --seed "$SEED" &
for p in casual commuter planner weekender builder sprawler optimiser idler chaos; do
  d=$DAYS; [ "$p" = chaos ] && d=2 # (fuzzing doesn't need a week)
  run --mode solo --persona "$p" --days "$d" --seed "$SEED" &
  while [ "$(jobs -r | wc -l)" -ge 4 ]; do sleep 5; done
done
wait
node --import tsx scripts/playtest/report.mts
