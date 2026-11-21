export function createCity() {
  const actors = [
    { name: "Ada", color: 0xd94f3d, x: -6.5, z: -30, yaw: 0, role: "walker", phase: 0.0, pose: "stand" },
    { name: "Ben", color: 0x2f6f9f, x: 6.5, z: -20, yaw: Math.PI, role: "walker", phase: 1.7, pose: "stand" },
    { name: "Cleo", color: 0xe0a83a, x: -6.5, z: 28, yaw: 0, role: "crosser", phase: 3.1, pose: "stand" },
    { name: "Dex", color: 0x4f9d5d, x: 6.5, z: 30, yaw: Math.PI, role: "delivery", phase: 2.2, pose: "stand" },
    { name: "Edie", color: 0x8a5fb0, x: -6.5, z: 0, yaw: 0, role: "walker", phase: 0.9, pose: "stand" },
    { name: "Finn", color: 0xc96f2e, x: 6.5, z: 5, yaw: Math.PI, role: "meeting", phase: 4.4, pose: "stand" },
    { name: "Gus", color: 0x3aa6a0, x: -6.5, z: -10, yaw: 0, role: "sweep", phase: 5.3, pose: "stand" },
    { name: "Hana", color: 0xd95f8a, x: 6.5, z: -32, yaw: Math.PI, role: "walker", phase: 2.8, pose: "stand" }
  ];
  return { minute: 7 * 60 + 40, elapsed: 0, actors, beat: null };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const periodOf = (minute) => {
  const h = minute / 60;
  if (h < 12) return "morning";
  if (h < 18) return "midday";
  return "evening";
};

export function currentPeriod(city) {
  return periodOf(city.minute);
}

export function clockText(city) {
  const m = Math.floor(city.minute % 1440);
  const h = Math.floor(m / 60);
  const mm = m % 60;
  const hh = h % 12 === 0 ? 12 : h % 12;
  const ampm = h < 12 ? "AM" : "PM";
  return `${hh}:${String(mm).padStart(2, "0")} ${ampm}`;
}

function schedule(actor, period) {
  if (period === "morning") {
    if (actor.role === "crosser") return { mode: "cross", target: actor.z < 0 ? -15 : 15 };
    if (actor.role === "delivery") return { mode: "walk", dir: 1 };
    if (actor.role === "sweep") return { mode: "pause", at: 0 };
    return { mode: "walk", dir: actor.x < 0 ? 1 : -1 };
  }
  if (period === "midday") {
    if (actor.role === "meeting") return { mode: "meet", partner: "Edie" };
    if (actor.role === "crosser") return { mode: "cross", target: actor.z < 0 ? 15 : -15 };
    if (actor.role === "delivery") return { mode: "pause", at: 0 };
    return { mode: "walk", dir: actor.x < 0 ? -1 : 1 };
  }
  if (actor.role === "meeting") return { mode: "meet", partner: "Edie" };
  if (actor.role === "crosser") return { mode: "walk", dir: actor.x < 0 ? -1 : 1 };
  if (actor.role === "delivery") return { mode: "walk", dir: -1 };
  return { mode: "pause", at: actor.z };
}

function setPose(actor, pose) {
  actor.pose = pose;
}

export function advance(city, seconds) {
  const dt = Math.max(0, Number(seconds) || 0);
  city.elapsed += dt;
  city.minute = (city.minute + dt * 2) % 1440;
  const period = currentPeriod(city);

  if (city.beat) {
    city.beat.remaining -= dt;
    if (city.beat.remaining <= 0) {
      const actor = city.actors.find(a => a.name === city.beat.actorName);
      if (actor) {
        actor.pose = "stand";
        actor.beatOverride = null;
      }
      city.beat = null;
    }
  }

  for (const actor of city.actors) {
    actor.phase += dt * 6;
    const sched = actor.beatOverride || schedule(actor, period);
    const speed = actor.beatOverride ? 1.1 : 1.0;

    if (sched.mode === "walk") {
      const dir = sched.dir;
      actor.z += dir * speed * dt;
      if (actor.z > 36) actor.z = -36;
      if (actor.z < -36) actor.z = 36;
      actor.yaw = dir > 0 ? 0 : Math.PI;
      setPose(actor, "walk");
    } else if (sched.mode === "pause") {
      actor.yaw = actor.x < 0 ? Math.PI / 2 : -Math.PI / 2;
      setPose(actor, actor.role === "sweep" ? "sweep" : "stand");
    } else if (sched.mode === "cross") {
      if (actor.crossToX === undefined) {
        actor.crossToX = actor.x < 0 ? 6.5 : -6.5;
      }
      const targetX = actor.crossToX;
      const dir = Math.sign(targetX - actor.x) || 1;
      const crosswalkZ = sched.target;
      if (Math.abs(actor.z - crosswalkZ) > 0.01) {
        const dz = crosswalkZ - actor.z;
        const step = Math.min(Math.abs(dz), speed * dt);
        actor.z += Math.sign(dz) * step;
        if (Math.abs(actor.z - crosswalkZ) <= 0.01) actor.z = crosswalkZ;
        actor.yaw = Math.sign(crosswalkZ - actor.z) > 0 ? 0 : Math.PI;
        setPose(actor, "walk");
      } else if (Math.abs(actor.x - targetX) > 0.01) {
        const dx = targetX - actor.x;
        const step = Math.min(Math.abs(dx), speed * dt);
        actor.x += Math.sign(dx) * step;
        if (Math.abs(actor.x - targetX) <= 0.01) actor.x = targetX;
        actor.yaw = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        setPose(actor, "walk");
      } else {
        actor.x = targetX;
        actor.z = crosswalkZ;
        actor.yaw = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        setPose(actor, "stand");
      }
    } else if (sched.mode === "meet") {
      const partner = city.actors.find(a => a.name === sched.partner);
      if (partner) {
        const dx = partner.x - actor.x;
        const dz = partner.z - actor.z;
        const d = Math.hypot(dx, dz);
        if (d > 2.2) {
          actor.x += (dx / d) * speed * dt;
          actor.z += (dz / d) * speed * dt;
          actor.yaw = Math.atan2(dx, dz);
          setPose(actor, "walk");
        } else {
          actor.yaw = Math.atan2(dx, dz);
          setPose(actor, "linger");
        }
      } else {
        setPose(actor, "stand");
      }
    } else {
      setPose(actor, "stand");
    }

    actor.x = clamp(actor.x, -6.5, 6.5);
    actor.z = clamp(actor.z, -36, 36);
    actor.yaw = Number.isFinite(actor.yaw) ? actor.yaw : 0;
    actor.phase = Number.isFinite(actor.phase) ? actor.phase : 0;
  }

  if (city.beat) {
    const actor = city.actors.find(a => a.name === city.beat.actorName);
    if (actor) {
      actor.pose = city.beat.pose;
    }
  }

  return city;
}

export function setBeat(city, activity, caption) {
  const known = {
    walk: { pose: "walk", route: { mode: "walk", dir: 1 } },
    sweep: { pose: "sweep", route: { mode: "pause", at: 0 } },
    deliver: { pose: "deliver", route: { mode: "walk", dir: -1 } },
    linger: { pose: "linger", route: { mode: "pause", at: 0 } },
    cross: { pose: "walk", route: { mode: "cross", target: -15 } }
  };
  if (!known[activity]) throw new Error(`Unknown beat activity: ${activity}`);
  if (typeof caption !== "string" || caption.trim().length === 0) throw new Error("Beat caption must be a non-empty string");

  const actor = city.actors.find(a => a.pose !== "walk" || a.role === "walker") || city.actors[0];
  actor.beatOverride = null;
  const spec = known[activity];
  actor.beatOverride = { ...spec.route };
  actor.pose = spec.pose;
  city.beat = {
    activity,
    caption: caption.trim(),
    actorName: actor.name,
    pose: spec.pose,
    remaining: 25
  };
  return city.beat;
}
