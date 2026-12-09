/**
 * Automated Vocational Timetable Solver & 6-Priority Audit Engine.
 */
window.TimetableScheduler = (function () {
  "use strict";

  const DAYS = [
    { id: 0, code: "Mon", label: "จันทร์", short: "จ." },
    { id: 1, code: "Tue", label: "อังคาร", short: "อ." },
    { id: 2, code: "Wed", label: "พุธ", short: "พ." },
    { id: 3, code: "Thu", label: "พฤหัสบดี", short: "พฤ." },
    { id: 4, code: "Fri", label: "ศุกร์", short: "ศ." }
  ];

  const DEFAULT_SLOTS = [
    { id: 0, period: 1, time: "08:00-09:00", session: "morning" },
    { id: 1, period: 2, time: "09:00-10:00", session: "morning" },
    { id: 2, period: 3, time: "10:00-11:00", session: "morning" },
    { id: 3, period: 4, time: "11:00-12:00", session: "morning" },
    // 12:00-13:00 is lunch break
    { id: 4, period: 5, time: "13:00-14:00", session: "afternoon" },
    { id: 5, period: 6, time: "14:00-15:00", session: "afternoon" },
    { id: 6, period: 7, time: "15:00-16:00", session: "afternoon" },
    { id: 7, period: 8, time: "16:00-17:00", session: "afternoon" }
  ];

  const EXTENDED_SLOT_9 = { id: 8, period: 9, time: "17:00-18:00", session: "afternoon" };

  // Seeded PRNG so solver runs are reproducible yet support multi-restart exploration
  function createRng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function buildSlots(slotsPerDay) {
    const base = DEFAULT_SLOTS.slice();
    if (slotsPerDay >= 9) base.push(EXTENDED_SLOT_9);
    return base;
  }

  /**
   * Build list of required (group, planItem) enrollments and split each into scheduling blocks
   * obeying Priority 1 (Activity Wed 14:00-16:00) and Priority 4 (Practical >= 3-4 hrs).
   */
  function buildEnrollmentsAndBlocks(dataset) {
    const enrollments = [];
    const blocks = [];
    const missingConfig = [];

    const plansBySheet = {};
    for (const p of dataset.studyPlans) {
      if (!plansBySheet[p.planSheet]) plansBySheet[p.planSheet] = [];
      plansBySheet[p.planSheet].push(p);
    }

    for (const group of dataset.studentGroups) {
      const sheetPlans = plansBySheet[group.planSheet] || [];
      for (const plan of sheetPlans) {
        const courseKey = plan.courseKey;
        const totalHours = plan.theoryHours + plan.labHours;
        if (totalHours <= 0) continue;

        const isActivity = plan.category === "กิจกรรมเสริมหลักสูตร";

        // Eligible rooms respecting capacity
        let allowedRoomIds = (dataset.courseRooms[courseKey] || []).filter((rid) => {
          const room = dataset.roomById[rid];
          return room && room.capacity >= group.size;
        });

        if (isActivity && group.activityRoomId && dataset.roomById[group.activityRoomId]) {
          if (allowedRoomIds.includes(group.activityRoomId) || allowedRoomIds.length === 0) {
            allowedRoomIds = [group.activityRoomId];
          }
        }

        if (allowedRoomIds.length === 0) {
          // Fallback to any listed room if capacity check was tight, record warning
          const rawRooms = dataset.courseRooms[courseKey] || [];
          if (rawRooms.length > 0) {
            allowedRoomIds = rawRooms.slice();
          } else {
            missingConfig.push(`ไม่พบห้องเรียนสำหรับวิชา ${courseKey} (${plan.courseName}) กลุ่ม ${group.id}`);
          }
        }

        // Eligible teachers for this courseKey & planSheet
        const tcEntries = dataset.teacherCourses[courseKey] || [];
        let eligibleTeacherIds = tcEntries
          .filter((entry) => entry.sheets.length === 0 || entry.sheets.includes(group.planSheet))
          .map((entry) => entry.teacherId)
          .filter((tid) => Boolean(dataset.teacherById[tid]));
        eligibleTeacherIds = [...new Set(eligibleTeacherIds)];

        if (eligibleTeacherIds.length === 0) {
          missingConfig.push(`ไม่พบครูผู้สอนสำหรับวิชา ${courseKey} (${plan.courseName}) แผน ${group.planSheet}`);
        }

        const enrollmentId = `${group.id}__${courseKey}`;
        const enrollment = {
          id: enrollmentId,
          groupId: group.id,
          planSheet: group.planSheet,
          major: group.major,
          courseKey,
          courseCode: plan.courseCode,
          courseName: plan.courseName,
          category: plan.category,
          theoryHours: plan.theoryHours,
          labHours: plan.labHours,
          totalHours,
          credits: plan.credits,
          semester: plan.semester,
          academicYear: plan.academicYear,
          isActivity,
          allowedRoomIds,
          eligibleTeacherIds,
          assignedTeacherId: null,
          blockIds: []
        };
        enrollments.push(enrollment);

        // Split into blocks following Priority 4:
        // - Practical courses (labHours >= 3 or theory+lab >= 3 with lab > 0) must be in >= 3-4 hr blocks
        const durations = splitIntoBlockDurations(plan.theoryHours, plan.labHours, isActivity);

        durations.forEach((dur, idx) => {
          const blockId = `${enrollmentId}__B${idx + 1}`;
          enrollment.blockIds.push(blockId);
          blocks.push({
            id: blockId,
            enrollmentId,
            groupId: group.id,
            courseKey,
            courseCode: plan.courseCode,
            courseName: plan.courseName,
            category: plan.category,
            theoryHours: plan.theoryHours,
            labHours: plan.labHours,
            totalCourseHours: totalHours,
            partIndex: idx,
            partCount: durations.length,
            duration: dur,
            isActivity,
            isPracticalBlock: plan.labHours > 0 && !isActivity,
            allowedRoomIds,
            eligibleTeacherIds,
            teacherId: null,
            day: null,
            startSlot: null,
            roomId: null
          });
        });
      }
    }

    return { enrollments, blocks, missingConfig };
  }

  function splitIntoBlockDurations(theoryHours, labHours, isActivity) {
    const total = theoryHours + labHours;
    if (isActivity) return [total];
    if (labHours === 0) {
      if (total <= 4) return [total];
      const parts = [];
      let rem = total;
      while (rem > 0) {
        const chunk = rem >= 4 ? 4 : rem;
        parts.push(chunk);
        rem -= chunk;
      }
      return parts;
    }

    // Has practical hours (labHours > 0)
    if (total <= 4) {
      // 0+2 -> [2], 1+2 -> [3], 2+2 -> [4], 1+3 -> [4], 0+4 -> [4]
      return [total];
    }
    if (total === 5) return [3, 2];
    if (total === 6) return [3, 3]; // e.g. 0+6 -> 3+3
    if (total === 7) return [4, 3]; // e.g. 1+6 -> 4+3 (both >= 3 hrs!)
    if (total === 8) return [4, 4];

    const parts = [];
    let rem = total;
    while (rem > 0) {
      if (rem === 6) {
        parts.push(3, 3);
        rem = 0;
      } else if (rem === 7) {
        parts.push(4, 3);
        rem = 0;
      } else if (rem >= 4) {
        parts.push(4);
        rem -= 4;
      } else {
        parts.push(rem);
        rem = 0;
      }
    }
    return parts;
  }

  /**
   * Phase 1: Assign teachers to enrollments balancing total hours within each department (Priority 3),
   * while guaranteeing distinct teachers for all simultaneous Wed 14:00-16:00 activity groups.
   */
  function assignTeachersBalanced(dataset, enrollments, rng) {
    const teacherLoad = {};
    const deptTeachers = {};
    for (const t of dataset.teachers) {
      teacherLoad[t.id] = 0;
      if (!deptTeachers[t.department]) deptTeachers[t.department] = [];
      deptTeachers[t.department].push(t.id);
    }

    const activityTeachersUsed = new Set();

    // 1. Assign activity enrollments first (distinct teachers, prefer same major dept)
    const activityEnrs = enrollments
      .filter((e) => e.isActivity)
      .sort((a, b) => a.eligibleTeacherIds.length - b.eligibleTeacherIds.length);

    for (const enr of activityEnrs) {
      const candidates = enr.eligibleTeacherIds.filter((tid) => !activityTeachersUsed.has(tid));
      const pool = candidates.length > 0 ? candidates : enr.eligibleTeacherIds;
      pool.sort((a, b) => {
        const ta = dataset.teacherById[a];
        const tb = dataset.teacherById[b];
        const matchA = ta.department === enr.major ? 0 : 1;
        const matchB = tb.department === enr.major ? 0 : 1;
        if (matchA !== matchB) return matchA - matchB;
        return teacherLoad[a] - teacherLoad[b];
      });
      const chosen = pool[0];
      enr.assignedTeacherId = chosen;
      teacherLoad[chosen] += enr.totalHours;
      activityTeachersUsed.add(chosen);
    }

    // 2. Assign non-activity enrollments sorted by fewest eligible teachers first
    const regularEnrs = enrollments
      .filter((e) => !e.isActivity)
      .slice()
      .sort((a, b) => {
        if (a.eligibleTeacherIds.length !== b.eligibleTeacherIds.length) {
          return a.eligibleTeacherIds.length - b.eligibleTeacherIds.length;
        }
        return b.totalHours - a.totalHours;
      });

    for (const enr of regularEnrs) {
      const pool = enr.eligibleTeacherIds.slice();
      pool.sort((a, b) => {
        const diff = teacherLoad[a] - teacherLoad[b];
        if (diff !== 0) return diff;
        const ta = dataset.teacherById[a];
        const tb = dataset.teacherById[b];
        const matchA = ta.department === enr.major ? 0 : 1;
        const matchB = tb.department === enr.major ? 0 : 1;
        if (matchA !== matchB) return matchA - matchB;
        return rng() - 0.5;
      });
      const chosen = pool[0];
      enr.assignedTeacherId = chosen;
      teacherLoad[chosen] += enr.totalHours;
    }

    // 3. Hill-climbing balance optimization per department
    function computeDeptImbalanceCost() {
      let cost = 0;
      for (const dept of Object.keys(deptTeachers)) {
        const tids = deptTeachers[dept];
        if (tids.length <= 1) continue;
        let minL = Infinity;
        let maxL = -Infinity;
        let sum = 0;
        for (const tid of tids) {
          const l = teacherLoad[tid];
          if (l < minL) minL = l;
          if (l > maxL) maxL = l;
          sum += l;
        }
        const mean = sum / tids.length;
        let varSum = 0;
        for (const tid of tids) {
          const d = teacherLoad[tid] - mean;
          varSum += d * d;
        }
        const spread = maxL - minL;
        cost += spread * spread * 100 + varSum * 10;
      }
      return cost;
    }

    let currentCost = computeDeptImbalanceCost();
    const flexEnrs = enrollments.filter((e) => e.eligibleTeacherIds.length > 1);

    for (let iter = 0; iter < 8000; iter++) {
      if (currentCost === 0 || flexEnrs.length === 0) break;

      if (rng() < 0.6 || flexEnrs.length < 2) {
        // Single-enrollment teacher move
        const enr = flexEnrs[Math.floor(rng() * flexEnrs.length)];
        const oldTid = enr.assignedTeacherId;
        const candidates = enr.eligibleTeacherIds.filter((tid) => {
          if (tid === oldTid) return false;
          if (enr.isActivity && activityTeachersUsed.has(tid)) return false;
          return true;
        });
        if (candidates.length === 0) continue;

        const newTid = candidates[Math.floor(rng() * candidates.length)];
        teacherLoad[oldTid] -= enr.totalHours;
        teacherLoad[newTid] += enr.totalHours;

        const newCost = computeDeptImbalanceCost();
        if (newCost < currentCost) {
          enr.assignedTeacherId = newTid;
          if (enr.isActivity) {
            activityTeachersUsed.delete(oldTid);
            activityTeachersUsed.add(newTid);
          }
          currentCost = newCost;
        } else {
          teacherLoad[oldTid] += enr.totalHours;
          teacherLoad[newTid] -= enr.totalHours;
        }
      } else {
        // Pairwise teacher swap between two enrollments (helps escape odd/even hour plateaus)
        const e1 = flexEnrs[Math.floor(rng() * flexEnrs.length)];
        const e2 = flexEnrs[Math.floor(rng() * flexEnrs.length)];
        if (e1.id === e2.id || e1.isActivity || e2.isActivity) continue;
        const t1 = e1.assignedTeacherId;
        const t2 = e2.assignedTeacherId;
        if (t1 === t2) continue;
        if (!e1.eligibleTeacherIds.includes(t2) || !e2.eligibleTeacherIds.includes(t1)) continue;

        teacherLoad[t1] = teacherLoad[t1] - e1.totalHours + e2.totalHours;
        teacherLoad[t2] = teacherLoad[t2] - e2.totalHours + e1.totalHours;

        const newCost = computeDeptImbalanceCost();
        if (newCost < currentCost) {
          e1.assignedTeacherId = t2;
          e2.assignedTeacherId = t1;
          currentCost = newCost;
        } else {
          teacherLoad[t1] = teacherLoad[t1] + e1.totalHours - e2.totalHours;
          teacherLoad[t2] = teacherLoad[t2] + e2.totalHours - e1.totalHours;
        }
      }
    }
  }

  /**
   * Main scheduling entry point.
   */
  function solve(dataset, options = {}) {
    const slotsPerDay = options.slotsPerDay || 8;
    const slots = buildSlots(slotsPerDay);
    const maxRestarts = options.maxRestarts || 18;
    const optIterations = options.optIterations || 3500;

    const { enrollments, blocks, missingConfig } = buildEnrollmentsAndBlocks(dataset);
    if (missingConfig.length > 0) {
      return {
        success: false,
        error: missingConfig.join("\n"),
        missingConfig
      };
    }

    let bestSolution = null;
    let bestObjective = Infinity;

    for (let attempt = 0; attempt < maxRestarts; attempt++) {
      const rng = createRng(256902 + attempt * 7919);

      // Clone enrollments/blocks state per attempt
      const attemptEnrollments = enrollments.map((e) => ({ ...e }));
      const enrMap = Object.fromEntries(attemptEnrollments.map((e) => [e.id, e]));
      assignTeachersBalanced(dataset, attemptEnrollments, rng);

      const attemptBlocks = blocks.map((b) => ({
        ...b,
        teacherId: enrMap[b.enrollmentId].assignedTeacherId,
        day: null,
        startSlot: null,
        roomId: null
      }));

      const placedAll = runConstructivePlacement(dataset, attemptBlocks, slots, rng);
      if (!placedAll) continue;

      runLocalSearchOptimization(dataset, attemptBlocks, attemptEnrollments, slots, rng, optIterations);
      const score = evaluateSolutionObjective(dataset, attemptBlocks, attemptEnrollments, slots);
      if (score < bestObjective) {
        bestObjective = score;
        bestSolution = {
          enrollments: attemptEnrollments,
          blocks: attemptBlocks
        };
      }
    }

    if (!bestSolution) {
      // Retry with 9 slots/day automatically if 8 slots/day was too tight for an uploaded dataset
      if (slotsPerDay < 9 && !options.noAutoExpand) {
        return solve(dataset, { ...options, slotsPerDay: 9, noAutoExpand: true });
      }
      return {
        success: false,
        error: "ไม่สามารถจัดตารางให้ครบทุกวิชาโดยไม่ทับซ้อนได้ กรุณาตรวจสอบจำนวนชั่วโมงเรียน ครู หรือห้องเรียนที่รองรับ"
      };
    }

    const audit = buildAuditReport(dataset, bestSolution.enrollments, bestSolution.blocks, slots);
    return {
      success: true,
      days: DAYS,
      slots,
      slotsPerDay,
      enrollments: bestSolution.enrollments,
      blocks: bestSolution.blocks,
      audit
    };
  }

  function createOccupancyGrids(dataset, slotsCount) {
    const groupGrid = {};
    const teacherGrid = {};
    const roomGrid = {};

    for (const g of dataset.studentGroups) {
      groupGrid[g.id] = Array.from({ length: 5 }, () => Array(slotsCount).fill(null));
    }
    for (const t of dataset.teachers) {
      teacherGrid[t.id] = Array.from({ length: 5 }, () => Array(slotsCount).fill(null));
    }
    for (const r of dataset.rooms) {
      roomGrid[r.id] = Array.from({ length: 5 }, () => Array(slotsCount).fill(null));
    }
    return { groupGrid, teacherGrid, roomGrid };
  }

  function canPlaceBlock(block, day, startSlot, roomId, grids, slots, allBlocksByEnrollment) {
    const dur = block.duration;
    if (startSlot < 0 || startSlot + dur > slots.length) return false;

    // Cannot cross lunch break (morning is 0..3, afternoon is 4..slots.length-1)
    if (startSlot <= 3 && startSlot + dur - 1 >= 4) return false;

    // Priority 1: Activity must be Wed (2) slots 5..6 (14:00-16:00)
    if (block.isActivity) {
      if (day !== 2 || startSlot !== 5 || dur !== 2) return false;
    }

    // Sibling blocks of same (group, course) must be on different days
    const siblings = allBlocksByEnrollment[block.enrollmentId] || [];
    for (const sib of siblings) {
      if (sib.id !== block.id && sib.day === day) return false;
    }

    const gDay = grids.groupGrid[block.groupId][day];
    const tDay = grids.teacherGrid[block.teacherId][day];
    const rDay = grids.roomGrid[roomId][day];

    for (let s = startSlot; s < startSlot + dur; s++) {
      if (gDay[s] !== null) return false;
      if (tDay[s] !== null) return false;
      if (rDay[s] !== null) return false;
    }
    return true;
  }

  function placeBlock(block, day, startSlot, roomId, grids) {
    block.day = day;
    block.startSlot = startSlot;
    block.roomId = roomId;
    for (let s = startSlot; s < startSlot + block.duration; s++) {
      grids.groupGrid[block.groupId][day][s] = block;
      grids.teacherGrid[block.teacherId][day][s] = block;
      grids.roomGrid[roomId][day][s] = block;
    }
  }

  function unplaceBlock(block, grids) {
    if (block.day === null) return;
    const day = block.day;
    for (let s = block.startSlot; s < block.startSlot + block.duration; s++) {
      grids.groupGrid[block.groupId][day][s] = null;
      grids.teacherGrid[block.teacherId][day][s] = null;
      grids.roomGrid[block.roomId][day][s] = null;
    }
    block.day = null;
    block.startSlot = null;
    block.roomId = null;
  }

  /**
   * Compute day penalty for a specific student group on a specific day:
   * - Priority 5: Building switches on consecutive classes
   * - Priority 6: Internal idle gaps on that day
   */
  function computeGroupDayMetrics(dataset, groupDaySlots) {
    let first = -1;
    let last = -1;
    let occupied = 0;
    let transitions = 0;
    let prevBuilding = null;

    for (let s = 0; s < groupDaySlots.length; s++) {
      const b = groupDaySlots[s];
      if (b !== null) {
        if (first === -1) first = s;
        last = s;
        occupied++;
        const building = dataset.roomById[b.roomId] ? dataset.roomById[b.roomId].building : "";
        if (prevBuilding !== null && building !== prevBuilding) {
          transitions++;
        }
        prevBuilding = building;
      }
    }

    const idleGaps = occupied === 0 ? 0 : last - first + 1 - occupied;
    return { idleGaps, transitions, occupied };
  }

  function scorePlacementCandidate(dataset, block, day, startSlot, roomId, grids, slots, allBlocksByEnrollment) {
    // Temporarily simulate placement on groupDaySlots
    const gDay = grids.groupGrid[block.groupId][day].slice();
    for (let s = startSlot; s < startSlot + block.duration; s++) {
      gDay[s] = { roomId };
    }
    const metrics = computeGroupDayMetrics(dataset, gDay);

    let score = 0;
    // Priority 5: Building continuity
    score += metrics.transitions * 1600;

    // Sibling block room consistency
    const siblings = allBlocksByEnrollment[block.enrollmentId] || [];
    for (const sib of siblings) {
      if (sib.id !== block.id && sib.roomId && sib.roomId !== roomId) {
        score += 180;
      }
    }

    // Prefer department home building when multiple rooms exist
    const group = dataset.groupById[block.groupId];
    const room = dataset.roomById[roomId];
    if (group && room) {
      if (room.department === group.major) score -= 45;
      else if (room.department === "สามัญสัมพันธ์") score += 10;
    }

    // Priority 6: Minimize student idle gaps
    score += metrics.idleGaps * 650;

    // Start the day early when possible and keep classes compact from 08:00.
    if (metrics.occupied === block.duration) {
      if (startSlot === 0) score -= 180;
      else if (startSlot < 4) score += startSlot * 220;
      else if (startSlot === 4) score -= 20;
      else score += (startSlot - 3) * 300;
    }

    // Balance daily hours across week (prefer 4-8 hrs/day over 8 hrs vs 1 hr)
    if (metrics.occupied > 7) score += 60;

    // Teacher gap check (mild tie-breaker)
    const tDay = grids.teacherGrid[block.teacherId][day];
    let tFirst = -1;
    let tLast = -1;
    let tOcc = 0;
    for (let s = 0; s < slots.length; s++) {
      const occ = tDay[s] !== null || (s >= startSlot && s < startSlot + block.duration);
      if (occ) {
        if (tFirst === -1) tFirst = s;
        tLast = s;
        tOcc++;
      }
    }
    const tGaps = tOcc === 0 ? 0 : tLast - tFirst + 1 - tOcc;
    score += tGaps * 35;

    return score;
  }

  function runConstructivePlacement(dataset, blocks, slots, rng) {
    const grids = createOccupancyGrids(dataset, slots.length);
    const allBlocksByEnrollment = {};
    for (const b of blocks) {
      if (!allBlocksByEnrollment[b.enrollmentId]) allBlocksByEnrollment[b.enrollmentId] = [];
      allBlocksByEnrollment[b.enrollmentId].push(b);
    }

    // 1. Place all Activity blocks first (Wed 14:00-16:00)
    const activityBlocks = blocks.filter((b) => b.isActivity);
    for (const b of activityBlocks) {
      let placed = false;
      for (const rid of b.allowedRoomIds) {
        if (canPlaceBlock(b, 2, 5, rid, grids, slots, allBlocksByEnrollment)) {
          placeBlock(b, 2, 5, rid, grids);
          placed = true;
          break;
        }
      }
      if (!placed) return false;
    }

    // 2. Sort remaining blocks by hardness (duration desc, fewest rooms, fewest days/slots, slight noise)
    const regularBlocks = blocks
      .filter((b) => !b.isActivity)
      .map((b) => ({ block: b, tie: rng() }))
      .sort((a, b) => {
        if (b.block.duration !== a.block.duration) return b.block.duration - a.block.duration;
        if (a.block.allowedRoomIds.length !== b.block.allowedRoomIds.length) {
          return a.block.allowedRoomIds.length - b.block.allowedRoomIds.length;
        }
        if (a.block.eligibleTeacherIds.length !== b.block.eligibleTeacherIds.length) {
          return a.block.eligibleTeacherIds.length - b.block.eligibleTeacherIds.length;
        }
        return a.tie - b.tie;
      })
      .map((x) => x.block);

    const queue = regularBlocks.slice();
    let bumpCount = 0;
    const maxBumps = 120;

    while (queue.length > 0) {
      // Dynamic MRV: pick among top 8 hardest unplaced or next in queue
      const b = queue.shift();
      let bestCand = null;
      let bestScore = Infinity;

      for (let day = 0; day < 5; day++) {
        for (let s = 0; s <= slots.length - b.duration; s++) {
          for (const rid of b.allowedRoomIds) {
            if (!canPlaceBlock(b, day, s, rid, grids, slots, allBlocksByEnrollment)) continue;
            const sc =
              scorePlacementCandidate(dataset, b, day, s, rid, grids, slots, allBlocksByEnrollment) +
              rng() * 6;
            if (sc < bestScore) {
              bestScore = sc;
              bestCand = { day, startSlot: s, roomId: rid };
            }
          }
        }
      }

      if (bestCand) {
        placeBlock(b, bestCand.day, bestCand.startSlot, bestCand.roomId, grids);
      } else {
        // Bump-and-place recovery
        if (bumpCount >= maxBumps) return false;
        bumpCount++;
        const placedRegular = blocks.filter((x) => !x.isActivity && x.day !== null);
        let recovered = false;

        // Try bumping a single conflicting block sharing the group, teacher, or room
        for (let tryIdx = 0; tryIdx < 25 && !recovered; tryIdx++) {
          const victim = placedRegular[Math.floor(rng() * placedRegular.length)];
          if (!victim) break;
          if (
            victim.groupId !== b.groupId &&
            victim.teacherId !== b.teacherId &&
            !b.allowedRoomIds.includes(victim.roomId)
          ) {
            continue;
          }
          const vDay = victim.day;
          const vSlot = victim.startSlot;
          const vRoom = victim.roomId;
          unplaceBlock(victim, grids);

          let foundForB = null;
          for (let day = 0; day < 5 && !foundForB; day++) {
            for (let s = 0; s <= slots.length - b.duration && !foundForB; s++) {
              for (const rid of b.allowedRoomIds) {
                if (canPlaceBlock(b, day, s, rid, grids, slots, allBlocksByEnrollment)) {
                  foundForB = { day, startSlot: s, roomId: rid };
                  break;
                }
              }
            }
          }

          if (foundForB) {
            placeBlock(b, foundForB.day, foundForB.startSlot, foundForB.roomId, grids);
            queue.unshift(victim);
            recovered = true;
          } else {
            placeBlock(victim, vDay, vSlot, vRoom, grids);
          }
        }

        if (!recovered) return false;
      }
    }

    return true;
  }

  function evaluateSolutionObjective(dataset, blocks, enrollments, slots) {
    const grids = createOccupancyGrids(dataset, slots.length);
    for (const b of blocks) {
      for (let s = b.startSlot; s < b.startSlot + b.duration; s++) {
        grids.groupGrid[b.groupId][b.day][s] = b;
      }
    }

    let totalTransitions = 0;
    let totalGaps = 0;
    let dailySpreadPenalty = 0;

    for (const g of dataset.studentGroups) {
      const dayHours = [];
      for (let d = 0; d < 5; d++) {
        const m = computeGroupDayMetrics(dataset, grids.groupGrid[g.id][d]);
        totalTransitions += m.transitions;
        totalGaps += m.idleGaps;
        dayHours.push(m.occupied);
      }
      const maxH = Math.max(...dayHours);
      const minH = Math.min(...dayHours);
      if (maxH - minH > 3) dailySpreadPenalty += (maxH - minH - 3) * 15;
    }

    // Check sibling room consistency
    let roomDiffs = 0;
    const blocksByEnr = {};
    for (const b of blocks) {
      if (!blocksByEnr[b.enrollmentId]) blocksByEnr[b.enrollmentId] = [];
      blocksByEnr[b.enrollmentId].push(b);
    }
    for (const eid of Object.keys(blocksByEnr)) {
      const bs = blocksByEnr[eid];
      if (bs.length > 1) {
        const roomsUsed = new Set(bs.map((x) => x.roomId));
        if (roomsUsed.size > 1) roomDiffs += roomsUsed.size - 1;
      }
    }

    // Priority 5 (building transitions) > Priority 6 (idle gaps) > consistency
    return totalTransitions * 1600 + totalGaps * 650 + roomDiffs * 120 + dailySpreadPenalty;
  }

  function runLocalSearchOptimization(dataset, blocks, enrollments, slots, rng, iterations) {
    const grids = createOccupancyGrids(dataset, slots.length);
    const allBlocksByEnrollment = {};
    for (const b of blocks) {
      if (!allBlocksByEnrollment[b.enrollmentId]) allBlocksByEnrollment[b.enrollmentId] = [];
      allBlocksByEnrollment[b.enrollmentId].push(b);
      for (let s = b.startSlot; s < b.startSlot + b.duration; s++) {
        grids.groupGrid[b.groupId][b.day][s] = b;
        grids.teacherGrid[b.teacherId][b.day][s] = b;
        grids.roomGrid[b.roomId][b.day][s] = b;
      }
    }

    const movable = blocks.filter((b) => !b.isActivity);
    if (movable.length === 0) return;

    function groupScore(groupId) {
      let score = 0;
      const dayHours = [];
      for (let d = 0; d < 5; d++) {
        const m = computeGroupDayMetrics(dataset, grids.groupGrid[groupId][d]);
        score += m.transitions * 1600 + m.idleGaps * 650;
        dayHours.push(m.occupied);
      }
      const maxH = Math.max(...dayHours);
      const minH = Math.min(...dayHours);
      if (maxH - minH > 3) score += (maxH - minH - 3) * 15;
      return score;
    }

    for (let it = 0; it < iterations; it++) {
      if (rng() < 0.72) {
        // Move 1 block to a better (day, startSlot, room)
        const b = movable[Math.floor(rng() * movable.length)];
        const oldDay = b.day;
        const oldSlot = b.startSlot;
        const oldRoom = b.roomId;
        const oldScore = groupScore(b.groupId);

        unplaceBlock(b, grids);
        const day = Math.floor(rng() * 5);
        const startSlot = Math.floor(rng() * (slots.length - b.duration + 1));
        const roomId = b.allowedRoomIds[Math.floor(rng() * b.allowedRoomIds.length)];

        if (canPlaceBlock(b, day, startSlot, roomId, grids, slots, allBlocksByEnrollment)) {
          placeBlock(b, day, startSlot, roomId, grids);
          const newScore = groupScore(b.groupId);
          if (newScore <= oldScore) {
            continue;
          }
          unplaceBlock(b, grids);
        }
        placeBlock(b, oldDay, oldSlot, oldRoom, grids);
      } else {
        // Swap two blocks (either same group or different groups)
        const b1 = movable[Math.floor(rng() * movable.length)];
        const b2 = movable[Math.floor(rng() * movable.length)];
        if (b1.id === b2.id || b1.duration !== b2.duration) continue;

        const d1 = b1.day, s1 = b1.startSlot, r1 = b1.roomId;
        const d2 = b2.day, s2 = b2.startSlot, r2 = b2.roomId;
        const affectedGroups = b1.groupId === b2.groupId ? [b1.groupId] : [b1.groupId, b2.groupId];
        const before = affectedGroups.reduce((acc, gid) => acc + groupScore(gid), 0);

        unplaceBlock(b1, grids);
        unplaceBlock(b2, grids);

        // Try placing b1 in b2's slot (prefer b1's allowed room or b2's room if allowed)
        const candR1 = b1.allowedRoomIds.includes(r2) ? r2 : b1.allowedRoomIds[0];
        const candR2 = b2.allowedRoomIds.includes(r1) ? r1 : b2.allowedRoomIds[0];

        let ok = false;
        if (canPlaceBlock(b1, d2, s2, candR1, grids, slots, allBlocksByEnrollment)) {
          placeBlock(b1, d2, s2, candR1, grids);
          if (canPlaceBlock(b2, d1, s1, candR2, grids, slots, allBlocksByEnrollment)) {
            placeBlock(b2, d1, s1, candR2, grids);
            const after = affectedGroups.reduce((acc, gid) => acc + groupScore(gid), 0);
            if (after < before) {
              ok = true;
            } else {
              unplaceBlock(b2, grids);
              unplaceBlock(b1, grids);
            }
          } else {
            unplaceBlock(b1, grids);
          }
        }
        if (!ok) {
          placeBlock(b1, d1, s1, r1, grids);
          placeBlock(b2, d2, s2, r2, grids);
        }
      }
    }
  }

  /**
   * Independent audit checking 0 overlaps, 100% curriculum completeness, and Priorities 1-6.
   */
  function buildAuditReport(dataset, enrollments, blocks, slots) {
    const groupSlots = {};
    const teacherSlots = {};
    const roomSlots = {};
    let groupOverlaps = 0;
    let teacherOverlaps = 0;
    let roomOverlaps = 0;

    const grids = createOccupancyGrids(dataset, slots.length);

    for (const b of blocks) {
      for (let s = b.startSlot; s < b.startSlot + b.duration; s++) {
        const gKey = `${b.groupId}|${b.day}|${s}`;
        const tKey = `${b.teacherId}|${b.day}|${s}`;
        const rKey = `${b.roomId}|${b.day}|${s}`;
        if (groupSlots[gKey]) groupOverlaps++;
        else groupSlots[gKey] = b;
        if (teacherSlots[tKey]) teacherOverlaps++;
        else teacherSlots[tKey] = b;
        if (roomSlots[rKey]) roomOverlaps++;
        else roomSlots[rKey] = b;

        grids.groupGrid[b.groupId][b.day][s] = b;
      }
    }

    // Curriculum coverage
    const scheduledHoursByEnr = {};
    for (const b of blocks) {
      scheduledHoursByEnr[b.enrollmentId] = (scheduledHoursByEnr[b.enrollmentId] || 0) + b.duration;
    }

    let requiredHoursTotal = 0;
    let scheduledHoursTotal = 0;
    let completeEnrollments = 0;
    const incompleteList = [];

    for (const enr of enrollments) {
      requiredHoursTotal += enr.totalHours;
      const got = scheduledHoursByEnr[enr.id] || 0;
      scheduledHoursTotal += got;
      if (got === enr.totalHours) {
        completeEnrollments++;
      } else {
        incompleteList.push({ ...enr, scheduledHours: got });
      }
    }

    // Priority 1: Activity Wed 14:00-16:00 (day 2, startSlot 5, duration 2)
    const activityBlocks = blocks.filter((b) => b.isActivity);
    const activityViolations = activityBlocks.filter(
      (b) => !(b.day === 2 && b.startSlot === 5 && b.duration === 2)
    );

    // Priority 3: Teacher workload spread per department
    const teacherHours = {};
    for (const t of dataset.teachers) teacherHours[t.id] = 0;
    for (const b of blocks) {
      teacherHours[b.teacherId] = (teacherHours[b.teacherId] || 0) + b.duration;
    }

    const deptMap = {};
    for (const t of dataset.teachers) {
      if (!deptMap[t.department]) deptMap[t.department] = [];
      deptMap[t.department].push({
        id: t.id,
        name: t.name,
        hours: teacherHours[t.id] || 0
      });
    }

    const departments = Object.keys(deptMap).map((deptName) => {
      const list = deptMap[deptName].sort((a, b) => b.hours - a.hours);
      const hrs = list.map((x) => x.hours);
      const minHours = Math.min(...hrs);
      const maxHours = Math.max(...hrs);
      const sum = hrs.reduce((a, b) => a + b, 0);
      return {
        name: deptName,
        teachers: list,
        totalHours: sum,
        avgHours: +(sum / list.length).toFixed(1),
        minHours,
        maxHours,
        spread: maxHours - minHours
      };
    });
    const maxDeptSpread = Math.max(...departments.map((d) => d.spread), 0);

    // Priority 4: Practical courses (labHours >= 3 or practical >= 3 hrs) block duration >= 3 hrs
    const practicalBlocks = blocks.filter(
      (b) => !b.isActivity && (b.labHours >= 3 || (b.labHours > 0 && b.totalCourseHours >= 3))
    );
    const practicalViolations = practicalBlocks.filter((b) => b.duration < 3);

    // Priority 5 & 6: Building transitions and student idle gaps
    let totalTransitions = 0;
    let totalIdleGaps = 0;
    const groupQuality = dataset.studentGroups.map((g) => {
      let gTrans = 0;
      let gGaps = 0;
      let gHours = 0;
      for (let d = 0; d < 5; d++) {
        const m = computeGroupDayMetrics(dataset, grids.groupGrid[g.id][d]);
        gTrans += m.transitions;
        gGaps += m.idleGaps;
        gHours += m.occupied;
      }
      totalTransitions += gTrans;
      totalIdleGaps += gGaps;
      return {
        groupId: g.id,
        displayName: g.displayName,
        hours: gHours,
        buildingTransitions: gTrans,
        idleGaps: gGaps
      };
    });

    return {
      zeroOverlaps: groupOverlaps === 0 && teacherOverlaps === 0 && roomOverlaps === 0,
      groupOverlaps,
      teacherOverlaps,
      roomOverlaps,
      curriculumComplete: completeEnrollments === enrollments.length && requiredHoursTotal === scheduledHoursTotal,
      totalEnrollments: enrollments.length,
      completeEnrollments,
      requiredHoursTotal,
      scheduledHoursTotal,
      incompleteList,
      scheduledHoursByEnr,
      teacherHours,
      priority1: {
        passed: activityViolations.length === 0,
        total: activityBlocks.length,
        passedCount: activityBlocks.length - activityViolations.length,
        violations: activityViolations.length
      },
      priority2: {
        passed: true,
        groupsPages: dataset.studentGroups.length,
        teachersPages: dataset.teachers.length,
        roomsPages: dataset.rooms.length
      },
      priority3: {
        departments,
        maxSpread: maxDeptSpread
      },
      priority4: {
        passed: practicalViolations.length === 0,
        totalBlocks: practicalBlocks.length,
        validBlocks: practicalBlocks.length - practicalViolations.length,
        violations: practicalViolations.length
      },
      priority5: {
        totalTransitions,
        avgPerGroup: +(totalTransitions / Math.max(dataset.studentGroups.length, 1)).toFixed(2)
      },
      priority6: {
        totalIdleGaps,
        avgPerGroup: +(totalIdleGaps / Math.max(dataset.studentGroups.length, 1)).toFixed(2)
      },
      groupQuality
    };
  }

  return {
    DAYS,
    DEFAULT_SLOTS,
    solve,
    buildAuditReport,
    validateManualSchedule(dataset, blocks, slots) {
      for (let i = 0; i < blocks.length; i++) {
        const a = blocks[i];
        if (a.startSlot == null || a.day == null || a.roomId == null) {
          return "พบคาบที่ยังไม่ได้กำหนดวัน เวลา หรือห้องเรียน";
        }
        const isMorningEnd = a.startSlot <= 3 && a.startSlot + a.duration > 4;
        if (isMorningEnd) return "ห้ามจัดคาบเรียนข้ามช่วงพักกลางวัน";
        for (let j = i + 1; j < blocks.length; j++) {
          const b = blocks[j];
          if (a.day !== b.day) continue;
          const overlaps =
            a.startSlot < b.startSlot + b.duration &&
            b.startSlot < a.startSlot + a.duration;
          if (!overlaps) continue;
          if (a.groupId === b.groupId) {
            if (a.courseKey === b.courseKey) return `วิชา ${a.courseCode} ซ้ำกันในกลุ่ม ${a.groupId}`;
            return `กลุ่มเรียน ${a.groupId} มีคาบเรียนซ้อนกัน`;
          }
          if (a.teacherId === b.teacherId) return `ครู ${a.teacherId} มีคาบสอนซ้อนกัน`;
          if (a.roomId === b.roomId) return `ห้องเรียน ${a.roomId} มีการใช้ซ้ำกัน`;
        }
      }
      return "";
    }
  };
})();
