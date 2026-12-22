-- Liga Seduh stage 2: the database rules agree with the pure rules (resolveMatch.js, stage 1).
-- supabase/tests/fixtures/liga-parity.json holds each case's INPUT (counts per cup, the judge's pick, the revote) and
-- the result resolveMatch gives; this test builds real rows from the same input and asks app.liga_resolve, then compares the
-- stage, how it was decided, who finished where, the points and the votes recorded. A unit test (parityFixture.test.js)
-- holds the copy embedded below equal to the file and the file equal to resolveMatch's own output, so neither side can
-- drift alone. Also here: the single place the walkover value lives, and the standings/results views.
begin;
select plan(33 + 4);

create schema t135;

-- ============ the fixture, embedded (a unit test keeps it equal to the file) ============
-- parity-fixture:begin
create temp table t135_fx as select
$fx$
{
  "note": "Liga Seduh match results. Source of truth: resolveMatch.js (stage 1), checked against app.liga_resolve by pgTAP 135. Brewers a, b, c are seat 1, 2, 3 (a walkover: the first came). absent: that brewer did not come to the group of three; the other two play a duo. counts is the first vote per cup, revoteCounts the second. Regenerate with LIGA_PARITY_WRITE=1 npx vitest run parityFixture, then paste into the SQL file.",
  "cases": [
    {
      "name": "triad clean 2-1-0",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 2,
        "b": 1
      },
      "expect": {
        "stage": "ready",
        "kind": "clean",
        "judgeUsed": false,
        "placements": [
          "a",
          "b",
          "c"
        ],
        "points": {
          "a": 3,
          "b": 1,
          "c": 0
        },
        "votesRec": {
          "a": 2,
          "b": 1,
          "c": 0
        }
      }
    },
    {
      "name": "triad clean, winner in seat 3",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 0,
        "b": 1,
        "c": 2
      },
      "expect": {
        "stage": "ready",
        "kind": "clean",
        "judgeUsed": false,
        "placements": [
          "c",
          "b",
          "a"
        ],
        "points": {
          "c": 3,
          "b": 1,
          "a": 0
        },
        "votesRec": {
          "a": 0,
          "b": 1,
          "c": 2
        }
      }
    },
    {
      "name": "triad votes still missing",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 2
      },
      "expect": {
        "stage": "votes"
      }
    },
    {
      "name": "triad no votes",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {},
      "expect": {
        "stage": "votes"
      }
    },
    {
      "name": "triad sweep waits for the revote",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "b": 3
      },
      "expect": {
        "stage": "revote"
      }
    },
    {
      "name": "triad sweep, revote orders the other two",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "b": 3
      },
      "revoteCounts": {
        "c": 2,
        "a": 1
      },
      "expect": {
        "stage": "ready",
        "kind": "sweep",
        "judgeUsed": false,
        "placements": [
          "b",
          "c",
          "a"
        ],
        "points": {
          "b": 3,
          "c": 1,
          "a": 0
        },
        "votesRec": {
          "b": 3,
          "c": 0,
          "a": 0
        }
      }
    },
    {
      "name": "triad sweep, revote with a wrong total",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "b": 3
      },
      "revoteCounts": {
        "c": 1,
        "a": 1
      },
      "expect": {
        "stage": "revote"
      }
    },
    {
      "name": "triad sweep, revote names the sweeper",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "b": 3
      },
      "revoteCounts": {
        "b": 2,
        "a": 1
      },
      "expect": {
        "stage": "revote"
      }
    },
    {
      "name": "triad deadlock waits for the judge",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 1,
        "b": 1,
        "c": 1
      },
      "expect": {
        "stage": "judge"
      }
    },
    {
      "name": "triad deadlock, judge picked, waits for the revote",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 1,
        "b": 1,
        "c": 1
      },
      "judgeVote": "c",
      "expect": {
        "stage": "revote"
      }
    },
    {
      "name": "triad deadlock, judge and revote",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 1,
        "b": 1,
        "c": 1
      },
      "judgeVote": "c",
      "revoteCounts": {
        "a": 1,
        "b": 2
      },
      "expect": {
        "stage": "ready",
        "kind": "judge",
        "judgeUsed": true,
        "placements": [
          "c",
          "b",
          "a"
        ],
        "points": {
          "c": 3,
          "b": 1,
          "a": 0
        },
        "votesRec": {
          "c": 2,
          "b": 1,
          "a": 1
        }
      }
    },
    {
      "name": "triad deadlock, a revote all for one cup",
      "type": "triad",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 1,
        "b": 1,
        "c": 1
      },
      "judgeVote": "a",
      "revoteCounts": {
        "b": 3
      },
      "expect": {
        "stage": "ready",
        "kind": "judge",
        "judgeUsed": true,
        "placements": [
          "a",
          "b",
          "c"
        ],
        "points": {
          "a": 3,
          "b": 1,
          "c": 0
        },
        "votesRec": {
          "a": 2,
          "b": 1,
          "c": 1
        }
      }
    },
    {
      "name": "triad with one absent: clean 2-0",
      "type": "triad",
      "absent": "b",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "c": 2
      },
      "expect": {
        "stage": "ready",
        "kind": "clean",
        "judgeUsed": false,
        "placements": [
          "c",
          "a"
        ],
        "points": {
          "c": 3,
          "a": 1
        },
        "votesRec": {
          "c": 2,
          "a": 0
        }
      }
    },
    {
      "name": "triad with one absent: votes missing",
      "type": "triad",
      "absent": "a",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "b": 1
      },
      "expect": {
        "stage": "votes"
      }
    },
    {
      "name": "triad with one absent: 1-1 waits for the judge",
      "type": "triad",
      "absent": "c",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 1,
        "b": 1
      },
      "expect": {
        "stage": "judge"
      }
    },
    {
      "name": "triad with one absent: 1-1 and the judge picks",
      "type": "triad",
      "absent": "a",
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "b": 1,
        "c": 1
      },
      "judgeVote": "c",
      "expect": {
        "stage": "ready",
        "kind": "judge",
        "judgeUsed": true,
        "placements": [
          "c",
          "b"
        ],
        "points": {
          "c": 3,
          "b": 1
        },
        "votesRec": {
          "c": 2,
          "b": 1
        }
      }
    },
    {
      "name": "duo clean 2-0",
      "type": "duo",
      "brewers": [
        "a",
        "b"
      ],
      "counts": {
        "b": 2
      },
      "expect": {
        "stage": "ready",
        "kind": "clean",
        "judgeUsed": false,
        "placements": [
          "b",
          "a"
        ],
        "points": {
          "b": 3,
          "a": 1
        },
        "votesRec": {
          "b": 2,
          "a": 0
        }
      }
    },
    {
      "name": "duo votes missing",
      "type": "duo",
      "brewers": [
        "a",
        "b"
      ],
      "counts": {
        "b": 1
      },
      "expect": {
        "stage": "votes"
      }
    },
    {
      "name": "duo 1-1 waits for the judge",
      "type": "duo",
      "brewers": [
        "a",
        "b"
      ],
      "counts": {
        "a": 1,
        "b": 1
      },
      "expect": {
        "stage": "judge"
      }
    },
    {
      "name": "duo 1-1 judge picks",
      "type": "duo",
      "brewers": [
        "a",
        "b"
      ],
      "counts": {
        "a": 1,
        "b": 1
      },
      "judgeVote": "b",
      "expect": {
        "stage": "ready",
        "kind": "judge",
        "judgeUsed": true,
        "placements": [
          "b",
          "a"
        ],
        "points": {
          "b": 3,
          "a": 1
        },
        "votesRec": {
          "b": 2,
          "a": 1
        }
      }
    },
    {
      "name": "walkover",
      "type": "walkover",
      "brewers": [
        "a",
        "b"
      ],
      "counts": {},
      "expect": {
        "stage": "ready",
        "kind": "walkover",
        "judgeUsed": false,
        "placements": [
          "a",
          "b"
        ],
        "points": {
          "a": 3,
          "b": 0
        },
        "votesRec": {
          "a": 0,
          "b": 0
        }
      }
    },
    {
      "name": "final 5-0-0 waits for the revote",
      "type": "triad",
      "isFinal": true,
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 5
      },
      "expect": {
        "stage": "revote"
      }
    },
    {
      "name": "final 5-0-0 with revote",
      "type": "triad",
      "isFinal": true,
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 5
      },
      "revoteCounts": {
        "b": 2,
        "c": 3
      },
      "expect": {
        "stage": "ready",
        "kind": "sweep",
        "judgeUsed": false,
        "placements": [
          "a",
          "c",
          "b"
        ],
        "points": {
          "a": 3,
          "c": 1,
          "b": 0
        },
        "votesRec": {
          "a": 5,
          "c": 0,
          "b": 0
        }
      }
    },
    {
      "name": "final 4-1-0 clean",
      "type": "triad",
      "isFinal": true,
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 4,
        "c": 1
      },
      "expect": {
        "stage": "ready",
        "kind": "clean",
        "judgeUsed": false,
        "placements": [
          "a",
          "c",
          "b"
        ],
        "points": {
          "a": 3,
          "c": 1,
          "b": 0
        },
        "votesRec": {
          "a": 4,
          "b": 0,
          "c": 1
        }
      }
    },
    {
      "name": "final 3-2-0 clean",
      "type": "triad",
      "isFinal": true,
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "b": 3,
        "c": 2
      },
      "expect": {
        "stage": "ready",
        "kind": "clean",
        "judgeUsed": false,
        "placements": [
          "b",
          "c",
          "a"
        ],
        "points": {
          "b": 3,
          "c": 1,
          "a": 0
        },
        "votesRec": {
          "a": 0,
          "b": 3,
          "c": 2
        }
      }
    },
    {
      "name": "final 4 votes is short of five",
      "type": "triad",
      "isFinal": true,
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 3,
        "b": 1
      },
      "expect": {
        "stage": "votes"
      }
    },
    {
      "name": "final 2-2-1 waits for the level pair revote",
      "type": "triad",
      "isFinal": true,
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 2,
        "b": 2,
        "c": 1
      },
      "expect": {
        "stage": "revote"
      }
    },
    {
      "name": "final 2-2-1 level pair revote",
      "type": "triad",
      "isFinal": true,
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 2,
        "b": 2,
        "c": 1
      },
      "revoteCounts": {
        "b": 3,
        "a": 2
      },
      "expect": {
        "stage": "ready",
        "kind": "level_top",
        "judgeUsed": false,
        "placements": [
          "b",
          "a",
          "c"
        ],
        "points": {
          "b": 3,
          "a": 1,
          "c": 0
        },
        "votesRec": {
          "a": 2,
          "b": 2,
          "c": 1
        }
      }
    },
    {
      "name": "final 3-1-1 level pair revote for 2nd and 3rd",
      "type": "triad",
      "isFinal": true,
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "a": 3,
        "b": 1,
        "c": 1
      },
      "revoteCounts": {
        "c": 4,
        "b": 1
      },
      "expect": {
        "stage": "ready",
        "kind": "level_bottom",
        "judgeUsed": false,
        "placements": [
          "a",
          "c",
          "b"
        ],
        "points": {
          "a": 3,
          "c": 1,
          "b": 0
        },
        "votesRec": {
          "a": 3,
          "b": 1,
          "c": 1
        }
      }
    },
    {
      "name": "final 3-1-1 waits for the revote",
      "type": "triad",
      "isFinal": true,
      "brewers": [
        "a",
        "b",
        "c"
      ],
      "counts": {
        "c": 3,
        "a": 1,
        "b": 1
      },
      "expect": {
        "stage": "revote"
      }
    },
    {
      "name": "two-brewer final 3-1 clean",
      "type": "duo",
      "isFinal": true,
      "brewers": [
        "a",
        "b"
      ],
      "counts": {
        "a": 3,
        "b": 1
      },
      "expect": {
        "stage": "ready",
        "kind": "clean",
        "judgeUsed": false,
        "placements": [
          "a",
          "b"
        ],
        "points": {
          "a": 3,
          "b": 1
        },
        "votesRec": {
          "a": 3,
          "b": 1
        }
      }
    },
    {
      "name": "two-brewer final 2-2 waits for the judge",
      "type": "duo",
      "isFinal": true,
      "brewers": [
        "a",
        "b"
      ],
      "counts": {
        "a": 2,
        "b": 2
      },
      "expect": {
        "stage": "judge"
      }
    },
    {
      "name": "two-brewer final 2-2 judge picks",
      "type": "duo",
      "isFinal": true,
      "brewers": [
        "a",
        "b"
      ],
      "counts": {
        "a": 2,
        "b": 2
      },
      "judgeVote": "a",
      "expect": {
        "stage": "ready",
        "kind": "judge",
        "judgeUsed": true,
        "placements": [
          "a",
          "b"
        ],
        "points": {
          "a": 3,
          "b": 1
        },
        "votesRec": {
          "a": 3,
          "b": 2
        }
      }
    }
  ]
}
$fx$::jsonb as j;
-- parity-fixture:end

create function t135.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000135' || lpad(n::text, 4, '0'))::uuid
$$;

insert into orgs (id, name, slug) values (t135.u(1), 'T135', 't135');

-- one event per case: the brewers a, b, c as roster entries, the match, its seats, votes, revote and the judge's pick
create function t135.build(ix int, c jsonb) returns uuid language plpgsql as $$
declare
  ev uuid := t135.u(1000 + ix);
  mt uuid := t135.u(2000 + ix);
  b text;
  pos int := 0;
  k text;
  v text;
begin
  insert into events (id, org_id, format, name) values (ev, t135.u(1), 'liga_seduh', 'Case ' || ix);
  insert into liga_matches (id, event_id, round, position, type, is_final)
    values (mt, ev, case when coalesce((c ->> 'isFinal')::boolean, false) then 0 else 1 end, 1, c ->> 'type',
            coalesce((c ->> 'isFinal')::boolean, false));
  for b in select jsonb_array_elements_text(c -> 'brewers') loop
    pos := pos + 1;
    insert into event_entries (id, event_id, display_name) values (t135.u(3000 + ix * 10 + pos), ev, b);
    insert into liga_seats (event_id, match_id, position, entry_id) values (ev, mt, pos, t135.u(3000 + ix * 10 + pos));
  end loop;
  for k, v in select * from jsonb_each_text(coalesce(c -> 'counts', '{}')) loop
    if v::int > 0 then
      insert into liga_vote_counts (event_id, match_id, stage, cup_entry_id, votes)
        select ev, mt, 'first', s.entry_id, v::int from liga_seats s join event_entries e on e.id = s.entry_id
         where s.match_id = mt and e.display_name = k;
    end if;
  end loop;
  for k, v in select * from jsonb_each_text(coalesce(c -> 'revoteCounts', '{}')) loop
    if v::int > 0 then
      insert into liga_vote_counts (event_id, match_id, stage, cup_entry_id, votes)
        select ev, mt, 'revote', s.entry_id, v::int from liga_seats s join event_entries e on e.id = s.entry_id
         where s.match_id = mt and e.display_name = k;
    end if;
  end loop;
  if c ? 'absent' then
    update liga_matches m set absent_entry_id = (select s.entry_id from liga_seats s join event_entries e on e.id = s.entry_id
                                                  where s.match_id = mt and e.display_name = c ->> 'absent')
     where m.id = mt;
  end if;
  if c ? 'judgeVote' then
    update liga_matches m set judge_vote_entry_id = (select s.entry_id from liga_seats s join event_entries e on e.id = s.entry_id
                                                      where s.match_id = mt and e.display_name = c ->> 'judgeVote')
     where m.id = mt;
  end if;
  return mt;
end $$;

-- what app.liga_resolve says, in the fixture's own words (names, not ids)
create function t135.got(mt uuid) returns jsonb language plpgsql as $$
declare
  r jsonb := app.liga_resolve(mt);
  nm jsonb := (select jsonb_object_agg(e.id::text, e.display_name) from liga_seats s join event_entries e on e.id = s.entry_id
                where s.match_id = mt);
begin
  if r ->> 'stage' <> 'ready' then
    return jsonb_build_object('stage', r ->> 'stage');
  end if;
  return jsonb_build_object(
    'stage', 'ready', 'kind', r ->> 'kind', 'judgeUsed', (r ->> 'judge_used')::boolean,
    'placements', (select jsonb_agg(nm ->> p order by o) from jsonb_array_elements_text(r -> 'placements') with ordinality t(p, o)),
    'points', (select jsonb_object_agg(nm ->> k, v) from jsonb_each(r -> 'points') x(k, v)),
    'votesRec', (select jsonb_object_agg(nm ->> k, v) from jsonb_each(r -> 'votes_rec') x(k, v)));
end $$;


-- every case: build the rows, ask the database, compare with what resolveMatch gave
select is(
  t135.got(t135.build(c.ord::int, c.c)),
  c.c -> 'expect',
  c.c ->> 'name'
)
from t135_fx, jsonb_array_elements(t135_fx.j -> 'cases') with ordinality c(c, ord)
order by c.ord;

-- the walkover value lives in one place (owner confirmed 22 Dec): 3 points and 0 votes
select is((select to_jsonb(w) from app.liga_walkover_rule() w), '{"points": 3, "votes": 0}'::jsonb, 'a walkover is worth 3 points and 0 votes');
select is(
  (select array_agg(app.liga_points('triad', p) order by p) from generate_series(1, 3) p) ||
  (select array_agg(app.liga_points('duo', p) order by p) from generate_series(1, 2) p),
  array[3, 1, 0, 3, 1],
  'points: triad 3-1-0, duo 3-1'
);
select is(
  (select jsonb_agg(app.liga_group_sizes(n) order by n) from generate_series(2, 9) n),
  '[[2], [3], [2, 2], [2, 3], [3, 3], [2, 2, 3], [2, 3, 3], [3, 3, 3]]'::jsonb,
  'groups of three, with duos where the field needs them'
);
select is(
  (select array_agg(app.liga_max_rounds(n) order by n) from generate_series(1, 10) n),
  array[0, 1, 1, 3, 2, 2, 3, 3, 4, 4],
  'the round ceiling: floor((n-1)/2), four brewers may play three'
);

select * from finish();
rollback;
