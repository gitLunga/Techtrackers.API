# Demo walkthrough

Records a continuous walkthrough of the whole system — every role, one ticket
from logged to rated — as a single video with on-screen captions.

```bash
# 1. The SLA sweep must be OFF, or a background escalation fires mid-take and
#    changes the screen under the camera.
cd server && SLA_JOB_ENABLED=false npm start
cd ../Techtrackers.Web && npm run dev
cd ../server && npm run db:seed && npm run db:seed:demo

# 2. Prove every selector still resolves — 90 seconds, not 15 minutes
node demo/walkthrough.mjs ./out 0.15

# 3. The real take (~18 minutes of video)
node demo/walkthrough.mjs ./out 2.0

# 4. Into something PowerPoint and phones will play, at ~15 minutes
ffmpeg -i ./out/*.webm -filter:v "setpts=PTS/1.2" -an \
  -c:v libx264 -preset medium -crf 27 -pix_fmt yuv420p -movflags +faststart \
  techtrackers-walkthrough.mp4
```

**Always do step 2 first.** A selector that has drifted costs 90 seconds to
find that way and eighteen minutes to find the other way.

The narration to read over it — or to follow while recording yourself — is in
[../docs/DEMO-SCRIPT.md](../docs/DEMO-SCRIPT.md).

Each step is individually isolated: one broken step logs a failure and a
screenshot rather than aborting the take, so a run always produces a video.
