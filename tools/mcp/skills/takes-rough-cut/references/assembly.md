# A five-second cut

For an illustrative timeline at least eight seconds long, place the two-second
hook before the three-second explanation. Each start is inclusive and each end
exclusive. Use actual project times and the revision returned by `timeline`.

```json
{
  "revision": "REPLACE_WITH_EXACT_REVISION",
  "name": "Hook and explanation",
  "operations": [
    { "op": "assemble", "ranges": [{ "start": 6, "end": 8 }, { "start": 1, "end": 4 }] }
  ]
}
```

With the returned draft UUID, inspect a sheet from 0 to 5 and frames on both
sides of the join at 2 seconds. Preview times refer to the draft. The original
project still has its previous duration. If a passage hits a gap or partial
transition, inspect nearby source boundaries before proposing another draft.
