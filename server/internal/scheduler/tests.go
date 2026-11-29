package scheduler

import "kanjidungeon/server/internal/clock"

// TestPlan is a registered school test (テスト対策, 4.5).
type TestPlan struct {
	TestDay    string
	CreatedDay string
	Skills     []string
}

// Days before the test on which each skill should appear, and days after it for ふりかえり.
var (
	PreTestOffsets  = []int{-10, -5, -2}
	PostTestOffsets = []int{7, 21, 60}
)

// PostTestSlack: if FSRS already showed the skill within this many days before a ふりかえり
// target, the target is considered done (FSRS took priority).
const PostTestSlack = 2

// TestDueSkills returns the skills that a test wants to show today, given when each skill
// was last seen (map skill → logical day).
func TestDueSkills(tests []TestPlan, lastSeen map[string]string, today string) map[string]bool {
	out := map[string]bool{}
	for _, t := range tests {
		pre := today < t.TestDay && clock.DiffDays(today, t.TestDay) <= 14
		for _, sk := range t.Skills {
			seen := lastSeen[sk]
			if pre {
				for _, off := range PreTestOffsets {
					target := clock.AddDays(t.TestDay, off)
					if target < t.CreatedDay {
						target = t.CreatedDay
					}
					if target <= today && seen < target {
						out[sk] = true
					}
				}
			}
			if today > t.TestDay {
				for _, off := range PostTestOffsets {
					target := clock.AddDays(t.TestDay, off)
					if target <= today && seen < clock.AddDays(target, -PostTestSlack) {
						out[sk] = true
					}
				}
			}
		}
	}
	return out
}
