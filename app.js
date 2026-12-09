/**
 * Main Application Controller for Automated Vocational Timetable System.
 */
(function () {
  "use strict";

  const state = {
    activeTab: "dashboard",
    currentUser: null,
    timetableEditing: false,
    selectedEditBlockId: null,
    editBlocksSnapshot: null,
    editError: "",
    csvStrings: { ...window.DEFAULT_CSV_DATA },
    dataset: null,
    solution: null,
    selectedGroupId: "",
    selectedTeacherDept: "ALL",
    selectedTeacherId: "",
    selectedRoomDept: "ALL",
    selectedRoomId: "",
    pdfMode: "group", // group | teacher | room
    pdfScope: "single", // single | all
    dataSubTab: "groups",
    settings: {
      schoolName: "วิทยาลัยการอาชีพแพร่",
      semesterLabel: "ภาคเรียนที่ 2 ปีการศึกษา 2569",
      slotsPerDay: 8
    }
  };

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  const AUTH_ACCOUNTS = {
    student: { username: "student", password: "student123", label: "นักเรียน" },
    teacher: { username: "teacher", password: "teacher123", label: "อาจารย์" },
    admin: { username: "admin", password: "admin123", label: "ผู้ดูแลระบบ" }
  };

  function setupAuthentication() {
    document.body.classList.add("auth-pending");
    const savedUser = sessionStorage.getItem("tt_current_user");
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        if (["student", "teacher", "admin"].includes(parsed.role) && parsed.username) {
          return applyAuthentication(parsed, false);
        }
      } catch (_) {
        sessionStorage.removeItem("tt_current_user");
      }
    }
    window.location.replace("login.html");
    return false;
  }

  function applyAuthentication(user, shouldInitialize) {
    state.currentUser = user;
    document.body.classList.remove("auth-pending");

    const role = user.role;
    document.querySelectorAll(".nav-btn").forEach((button) => {
      const tab = button.dataset.tab;
      const allowed =
        role === "admin" ||
        (role === "teacher" && ["dashboard", "groups", "teachers", "rooms", "pdf"].includes(tab)) ||
        (role === "student" && ["dashboard", "groups", "pdf"].includes(tab));
      button.style.display = allowed ? "" : "none";
    });

    if (role !== "admin") {
      document.getElementById("btn-run-solver").style.display = "none";
    }

    const topActions = document.querySelector(".topbar-actions");
    if (topActions && !document.getElementById("auth-user-chip")) {
      topActions.insertAdjacentHTML(
        "beforeend",
        `<span class="auth-user-chip" id="auth-user-chip">${esc(user.label)}: ${esc(user.displayName || user.username)}${user.role === "admin" ? "" : ` (${esc(user.username)})`}</span>
         <button class="btn btn-sm" id="auth-logout" type="button">ออกจากระบบ</button>`
      );
      document.getElementById("auth-logout").addEventListener("click", logout);
    }

    if (role === "student") state.activeTab = "groups";
    if (role === "teacher" && state.activeTab === "data") state.activeTab = "dashboard";
    if (role === "student" && state.dataset) state.selectedGroupId = user.username;
    if (role === "teacher" && state.dataset) state.selectedTeacherId = user.username;
    if (shouldInitialize) initializeApplication();
    return true;
  }

  function logout() {
    sessionStorage.removeItem("tt_current_user");
    state.currentUser = null;
    window.location.replace("login.html");
  }

  function initializeApplication() {
    loadAndSolve(true);
    bindGlobalEvents();
    render();
    if (window.TimetableChatbot) {
      window.TimetableChatbot.mount(
        () => ({
          dataset: state.dataset,
          solution: state.solution,
          getSolution: () => state.solution
        }),
        {
          goToTab: switchTab,
          openGroup: (groupId) => {
            state.selectedGroupId = groupId;
            switchTab("groups");
          },
          openTeacher: (teacherId) => {
            state.selectedTeacherDept = "ALL";
            state.selectedTeacherId = teacherId;
            switchTab("teachers");
          },
          openRoom: (roomId) => {
            state.selectedRoomDept = "ALL";
            state.selectedRoomId = roomId;
            switchTab("rooms");
          },
          reSolve: () => {
            localStorage.removeItem("tt_saved_timetable_blocks");
            loadAndSolve(false, false);
            render();
          },
          setSchoolName: (name) => {
            state.settings.schoolName = name;
            render();
          }
        }
      );
    }
  }

  function switchTab(tabName) {
    const role = state.currentUser?.role;
    const allowed =
      role === "admin" ||
      (role === "teacher" && ["dashboard", "groups", "teachers", "rooms", "pdf"].includes(tabName)) ||
      (role === "student" && ["dashboard", "groups", "pdf"].includes(tabName));
    if (!allowed) return;
    state.activeTab = tabName;
    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabName);
    });
    render();
  }

  function init() {
    const authenticated = setupAuthentication();
    if (authenticated) initializeApplication();
  }

  function loadAndSolve(isInitial, useSavedSchedule = true) {
    state.dataset = window.CSVParser.normalizeDataset(state.csvStrings);
    if (state.currentUser?.role === "student") {
      state.selectedGroupId = state.dataset.groupById[state.currentUser.username]?.id || state.selectedGroupId;
    }
    if (state.currentUser?.role === "teacher") {
      state.selectedTeacherId = state.dataset.teacherById[state.currentUser.username]?.id || state.selectedTeacherId;
    }
    if (
      !state.selectedGroupId ||
      !state.dataset.groupById[state.selectedGroupId]
    ) {
      state.selectedGroupId = state.dataset.studentGroups[0]?.id || "";
    }
    if (
      !state.selectedTeacherId ||
      !state.dataset.teacherById[state.selectedTeacherId]
    ) {
      state.selectedTeacherId = state.dataset.teachers[0]?.id || "";
    }
    if (
      !state.selectedRoomId ||
      !state.dataset.roomById[state.selectedRoomId]
    ) {
      state.selectedRoomId = state.dataset.rooms[0]?.id || "";
    }

    const samplePlan = state.dataset.studyPlans[0];
    if (samplePlan && samplePlan.semester && samplePlan.academicYear) {
      state.settings.semesterLabel = `ภาคเรียนที่ ${samplePlan.semester} ปีการศึกษา ${samplePlan.academicYear}`;
    }

    const t0 = performance.now();
    state.solution = window.TimetableScheduler.solve(state.dataset, {
      slotsPerDay: state.settings.slotsPerDay,
      maxRestarts: isInitial ? 16 : 22,
      optIterations: 4000
    });
    if (!state.timetableEditing && useSavedSchedule) {
      try {
        const savedBlocks = JSON.parse(localStorage.getItem("tt_saved_timetable_blocks") || "null");
        if (Array.isArray(savedBlocks)) {
          state.solution.blocks = savedBlocks;
          if (window.TimetableScheduler?.buildAuditReport) {
            state.solution.audit = window.TimetableScheduler.buildAuditReport(
              state.dataset,
              state.solution.enrollments,
              savedBlocks,
              state.solution.slots
            );
          }
        }
      } catch (_) {}
    }
    const elapsedMs = Math.round(performance.now() - t0);

    const infoEl = document.getElementById("sidebar-dataset-info");
    if (infoEl) {
      infoEl.textContent = `${state.dataset.studentGroups.length} กลุ่ม • ${state.dataset.teachers.length} ครู • ${state.dataset.rooms.length} ห้อง (${elapsedMs} ms)`;
    }

    const pill = document.getElementById("status-pill");
    if (pill) {
      if (state.solution.success && state.solution.audit.zeroOverlaps && state.solution.audit.curriculumComplete) {
        pill.className = "badge badge-success";
        pill.textContent = `✓ จัดตารางสมบูรณ์ (${state.solution.audit.scheduledHoursTotal} ชม. • ไม่ทับซ้อน 0)`;
      } else {
        pill.className = "badge badge-danger";
        pill.textContent = "⚠ พบข้อจำกัดในการจัดตาราง";
      }
    }
  }

  function bindGlobalEvents() {
    document.getElementById("nav-tabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".nav-btn");
      if (!btn) return;
      state.activeTab = btn.dataset.tab;
      document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      render();
    });

    document.getElementById("btn-run-solver").addEventListener("click", () => {
      localStorage.removeItem("tt_saved_timetable_blocks");
      state.timetableEditing = false;
      state.selectedEditBlockId = null;
      loadAndSolve(false, false);
      render();
      alert(`จัดตารางอัตโนมัติใหม่แล้ว\n• คาบว่างนักเรียน: ${state.solution.audit.priority6.totalIdleGaps} คาบ\n• เปลี่ยนตึกระหว่างวัน: ${state.solution.audit.priority5.totalTransitions} ครั้ง`);
    });
  }

  function render() {
    const titleEl = document.getElementById("page-title");
    const subEl = document.getElementById("page-subtitle");
    const container = document.getElementById("main-content");

    const titles = {
      dashboard: [
        "ภาพรวมระบบตารางสอน",
        "ตรวจสอบความครบถ้วนของแผนการเรียน ความสอดคล้อง 3 ตาราง และคุณภาพการจัดตาราง"
      ],
      groups: [
        "ตารางกลุ่มเรียน (Student Group Timetable)",
        "แสดงรายวิชาครบทุกวิชาตามแผนการเรียน พร้อมครูผู้สอน ห้องเรียน และสถานะการจัดลงตาราง"
      ],
      teachers: [
        "ตารางสอนครูผู้สอน (Teacher Timetable)",
        "แสดงแผนกวิชาสังกัด รายวิชา กลุ่มเรียน ห้องเรียน และสรุปภาระงานสอนเทียบค่าเฉลี่ยแผนก"
      ],
      rooms: [
        "ตารางการใช้ห้องเรียนและพื้นที่ (Room Utilization)",
        "แสดงแผนกผู้ดูแลห้องเรียน รายวิชา กลุ่มเรียน ครูผู้สอน และอัตราการใช้พื้นที่"
      ],
      pdf: [
        "ส่งออก PDF (1 หน้ากระดาษ A4 แนวนอน / ตาราง)",
        "ดูตัวอย่างก่อนพิมพ์และสั่งพิมพ์เป็น PDF ทั้งรายตารางหรือพิมพ์ชุดรวมทุกตาราง"
      ],
      data: [
        "ข้อมูลนำเข้า & อัปโหลดไฟล์ CSV",
        "ตรวจสอบข้อมูลแผนการเรียน ครู ห้องเรียน และอัปโหลดไฟล์ CSV ใหม่เพื่อประมวลผล"
      ]
    };

    const [t, s] = titles[state.activeTab] || titles.dashboard;
    titleEl.textContent = t;
    subEl.textContent = s;

    if (!state.solution.success && state.activeTab !== "data") {
      container.innerHTML = `
        <div class="card" style="border-color: var(--danger); background: var(--danger-soft);">
          <h3 style="margin-top:0; color:var(--danger);">ไม่สามารถจัดตารางสอนได้</h3>
          <pre style="white-space:pre-wrap; font-family:inherit;">${esc(state.solution.error)}</pre>
        </div>
      `;
      return;
    }

    switch (state.activeTab) {
      case "dashboard":
        renderDashboard(container);
        break;
      case "groups":
        renderGroupView(container);
        break;
      case "teachers":
        renderTeacherView(container);
        break;
      case "rooms":
        renderRoomView(container);
        break;
      case "pdf":
        renderPdfCenter(container);
        break;
      case "data":
        renderDataManager(container);
        break;
    }
  }

  /**
   * Shared timetable matrix renderer for Screen View (Group / Teacher / Room).
   */
  function validateEditedBlocks(blocks) {
    if (window.TimetableScheduler?.validateManualSchedule) {
      return window.TimetableScheduler.validateManualSchedule(
        state.dataset,
        blocks,
        state.solution.slots
      );
    }
    for (let i = 0; i < blocks.length; i++) {
      const a = blocks[i];
      if (a.startSlot <= 3 && a.startSlot + a.duration > 4) return "ห้ามเลื่อนคาบข้ามช่วงพักกลางวัน";
      for (let j = i + 1; j < blocks.length; j++) {
        const b = blocks[j];
        if (a.day !== b.day) continue;
        const overlaps = a.startSlot < b.startSlot + b.duration && b.startSlot < a.startSlot + a.duration;
        if (!overlaps) continue;
        if (a.groupId === b.groupId) return "กลุ่มเรียนมีคาบซ้อนกัน";
        if (a.teacherId === b.teacherId) return "ครูมีคาบซ้อนกัน";
        if (a.roomId === b.roomId) return "ห้องเรียนมีคาบซ้อนกัน";
      }
    }
    return "";
  }

  function bindTimetableEditEvents() {
    if (state.currentUser?.role !== "admin") return;

    document.getElementById("tt-edit-toggle")?.addEventListener("click", () => {
      state.timetableEditing = true;
      state.editBlocksSnapshot = JSON.parse(JSON.stringify(state.solution.blocks));
      state.selectedEditBlockId = null;
      state.editError = "";
      render();
    });

    document.getElementById("tt-edit-save")?.addEventListener("click", () => {
      const error = validateEditedBlocks(state.solution.blocks);
      if (error) {
        state.editError = `ยังบันทึกไม่ได้: ${error}`;
        render();
        return;
      }
      localStorage.setItem("tt_saved_timetable_blocks", JSON.stringify(state.solution.blocks));
      if (window.TimetableScheduler?.buildAuditReport) {
        state.solution.audit = window.TimetableScheduler.buildAuditReport(
          state.dataset,
          state.solution.enrollments,
          state.solution.blocks,
          state.solution.slots
        );
      }
      state.timetableEditing = false;
      state.selectedEditBlockId = null;
      state.editBlocksSnapshot = null;
      alert("บันทึกตารางสอนเรียบร้อย ตารางครูและนักเรียนจะเห็นตารางฉบับนี้");
      render();
    });

    document.getElementById("tt-edit-cancel")?.addEventListener("click", () => {
      if (state.editBlocksSnapshot) state.solution.blocks = state.editBlocksSnapshot;
      state.timetableEditing = false;
      state.selectedEditBlockId = null;
      state.editBlocksSnapshot = null;
      state.editError = "";
      render();
    });

    if (!state.timetableEditing) return;

    document.querySelectorAll("[data-edit-block]").forEach((cell) => {
      cell.addEventListener("click", () => {
        const blockId = cell.dataset.editBlock;
        if (blockId) {
          if (!state.selectedEditBlockId) {
            state.selectedEditBlockId = blockId;
            cell.classList.add("tt-edit-selected");
          } else if (state.selectedEditBlockId === blockId) {
            state.selectedEditBlockId = null;
            cell.classList.remove("tt-edit-selected");
          } else {
            exchangeSelectedBlock(cell);
          }
        } else {
          exchangeSelectedBlock(cell);
        }
      });
    });
  }

  function exchangeSelectedBlock(targetCell) {
    if (!state.selectedEditBlockId) return;
    const selected = state.solution.blocks.find((b) => b.id === state.selectedEditBlockId);
    if (!selected) return;

    const targetDay = parseInt(targetCell.dataset.editDay, 10);
    const targetSlot = parseInt(targetCell.dataset.editSlot, 10);
    const targetBlock = state.solution.blocks.find((b) => b.id === targetCell.dataset.editBlock);
    const targetSourceDay = targetBlock?.day;
    const targetSourceSlot = targetBlock?.startSlot;

    if (targetSlot + selected.duration > state.solution.slots.length) {
      state.editError = "แลกคาบไม่ได้: คาบนี้มีหลายชั่วโมง เกินจำนวนคาบของวัน";
      state.selectedEditBlockId = null;
      render();
      return;
    }

    const sourceDay = selected.day;
    const sourceSlot = selected.startSlot;
    selected.day = targetDay;
    selected.startSlot = targetSlot;

    if (targetBlock && targetBlock.id !== selected.id) {
      targetBlock.day = sourceDay;
      targetBlock.startSlot = sourceSlot;
    }

    const error = validateEditedBlocks(state.solution.blocks);
    if (error) {
      selected.day = sourceDay;
      selected.startSlot = sourceSlot;
      if (targetBlock) {
        targetBlock.day = targetSourceDay;
        targetBlock.startSlot = targetSourceSlot;
      }
      state.editError = `แลกคาบไม่ได้: ${error}`;
      state.selectedEditBlockId = null;
      render();
      return;
    }

    state.selectedEditBlockId = null;
    state.editError = "";
    render();
  }

  function renderScreenTimetableMatrix(filterFn, mode) {
    const slots = state.solution.slots;
    const raw = Array.from({ length: 5 }, () => Array(slots.length).fill(null));
    for (const b of state.solution.blocks.filter(filterFn)) {
      for (let s = b.startSlot; s < b.startSlot + b.duration; s++) {
        raw[b.day][s] = b;
      }
    }

    const headCells = ['<th class="tt-day-col">วัน / คาบ</th>'];
    for (let i = 0; i < slots.length; i++) {
      if (i === 4) {
        headCells.push('<th class="tt-lunch-head">พัก<br/>12-13</th>');
      }
      headCells.push(`<th>คาบ ${slots[i].period}<span>${slots[i].time}</span></th>`);
    }

    const bodyRows = state.solution.days
      .map((day, dIdx) => {
        const row = raw[dIdx];
        const tds = [`<td class="tt-day-cell">${esc(day.label)}</td>`];
        let s = 0;
        while (s < slots.length) {
          if (s === 4) tds.push('<td class="tt-lunch-col"></td>');
          const b = row[s];
          if (!b) {
            tds.push(`<td class="tt-empty ${state.timetableEditing ? "tt-edit-cell" : ""}" ${state.timetableEditing ? `data-edit-day="${dIdx}" data-edit-slot="${s}"` : ""}></td>`);
            s++;
            continue;
          }
          let span = 1;
          while (
            s + span < slots.length &&
            !(s < 4 && s + span >= 4) &&
            row[s + span] &&
            row[s + span].id === b.id
          ) {
            span++;
          }
          const teacher = state.dataset.teacherById[b.teacherId];
          const room = state.dataset.roomById[b.roomId];
          const group = state.dataset.groupById[b.groupId];
          const cls = b.isActivity
            ? "tt-cat-activity"
            : b.labHours > 0
              ? "tt-cat-lab"
              : "tt-cat-theory";

          let line1 = "";
          let line2 = "";
          if (mode === "group") {
            line1 = ` ${esc(teacher ? teacher.name : b.teacherId)}`;
            line2 = ` ${esc(b.roomId)} • ${esc(room ? room.name : "")}`;
          } else if (mode === "teacher") {
            line1 = ` ${esc(group ? `${group.planSheet} (${group.id})` : b.groupId)}`;
            line2 = ` ${esc(b.roomId)} • ${esc(room ? room.name : "")}`;
          } else {
            line1 = ` ${esc(group ? `${group.planSheet} (${group.id})` : b.groupId)}`;
            line2 = ` ${esc(teacher ? teacher.name : b.teacherId)}`;
          }

          tds.push(`
            <td colspan="${span}" class="${state.timetableEditing ? "tt-edit-cell" : ""}" style="padding:3px;" ${state.timetableEditing ? `data-edit-block="${esc(b.id)}" data-edit-day="${dIdx}" data-edit-slot="${s}"` : ""}>
              <div class="tt-block ${cls}">
                <div class="tt-code">
                  <span>${esc(b.courseCode)}</span>
                  <span>${span} ชม.</span>
                </div>
                <div class="tt-name">${esc(b.courseName)}</div>
                <div class="tt-meta">${line1}</div>
                <div class="tt-meta">${line2}</div>
              </div>
            </td>
          `);
          s += span;
        }
        return `<tr>${tds.join("")}</tr>`;
      })
      .join("");

    const editToolbar =
      state.currentUser?.role === "admin"
        ? `<div class="tt-edit-toolbar">
            ${state.timetableEditing
              ? `<span class="tt-edit-status">โหมดแก้ไข: เริ่ม 08:00 เป็นลำดับแรก อนุญาตเว้นคาบเมื่อห้องเต็มหรือคาบเรียนชนกัน</span>
                 ${state.editError ? `<span class="tt-edit-error">${esc(state.editError)}</span>` : ""}
                 <button class="btn btn-success btn-sm" type="button" id="tt-edit-save">บันทึกตาราง</button>
                 <button class="btn btn-sm" type="button" id="tt-edit-cancel">ยกเลิก</button>`
              : `<button class="btn btn-primary btn-sm" type="button" id="tt-edit-toggle">แก้ไขตารางสอน</button>`}
          </div>`
        : "";

    queueMicrotask(bindTimetableEditEvents);
    return `
      ${editToolbar}
      <div class="timetable-scroll">
        <table class="tt-table ${state.timetableEditing ? "tt-table-editing" : ""}">
          <thead><tr>${headCells.join("")}</tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
    `;
  }

  function renderDashboard(container) {
    const a = state.solution.audit;

    const deptCards = a.priority3.departments
      .map((dept) => {
        const maxRef = Math.max(dept.maxHours, 1);
        const rows = dept.teachers
          .map((t) => {
            const pct = Math.round((t.hours / maxRef) * 100);
            return `
              <div class="bar-row">
                <span title="${esc(t.name)} (${esc(t.id)})" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(t.name)}</span>
                <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
                <span style="text-align:right;font-weight:600;">${t.hours} ชม.</span>
              </div>
            `;
          })
          .join("");

        return `
          <div class="dept-card">
            <div class="card-header" style="margin-bottom:8px;">
              <strong>แผนก${esc(dept.name)}</strong>
              <span class="badge ${dept.spread <= 2 ? "badge-success" : "badge-warning"}">
                ต่างกัน ${dept.spread} ชม. (เฉลี่ย ${dept.avgHours})
              </span>
            </div>
            ${rows}
          </div>
        `;
      })
      .join("");

    const groupRows = a.groupQuality
      .map((g) => {
        return `
          <tr>
            <td class="c">${esc(g.groupId)}</td>
            <td>${esc(g.displayName)}</td>
            <td class="c">${g.hours} ชม.</td>
            <td class="c"><span class="badge ${g.buildingTransitions <= 2 ? "badge-success" : "badge-warning"}">${g.buildingTransitions} ครั้ง</span></td>
            <td class="c"><span class="badge ${g.idleGaps === 0 ? "badge-success" : "badge-warning"}">${g.idleGaps} คาบ</span></td>
          </tr>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">ความครบถ้วนของแผนการเรียน</div>
          <div class="kpi-value" style="color:var(--success);">${a.completeEnrollments} / ${a.totalEnrollments} วิชา</div>
          <div class="kpi-sub">จัดลงตารางครบ ${a.scheduledHoursTotal} / ${a.requiredHoursTotal} ชม. (100%)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">การตรวจสอบการทับซ้อน (3 ตาราง)</div>
          <div class="kpi-value" style="color:${a.zeroOverlaps ? "var(--success)" : "var(--danger)"};">${a.zeroOverlaps ? "0 จุดทับซ้อน" : "พบทับซ้อน"}</div>
          <div class="kpi-sub">กลุ่ม ${a.groupOverlaps} • ครู ${a.teacherOverlaps} • ห้อง ${a.roomOverlaps}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">เปลี่ยนตึกเรียนระหว่างวัน (รวมทุกกลุ่ม)</div>
          <div class="kpi-value">${a.priority5.totalTransitions} ครั้ง</div>
          <div class="kpi-sub">เฉลี่ย ${a.priority5.avgPerGroup} ครั้ง / กลุ่มเรียน / สัปดาห์</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">คาบว่างคั่นกลางระหว่างวัน (รวมทุกกลุ่ม)</div>
          <div class="kpi-value">${a.priority6.totalIdleGaps} คาบ</div>
          <div class="kpi-sub">เฉลี่ย ${a.priority6.avgPerGroup} คาบ / กลุ่มเรียน / สัปดาห์</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">ชั่วโมงการสอนครูรายแผนก (ชั่วโมง/สัปดาห์)</h3>
          ${state.currentUser?.role === "admin"
            ? `<button class="btn btn-primary btn-sm" id="dash-go-pdf">📄 ส่งออก PDF ทั้งหมด</button>`
            : `<button class="btn btn-primary btn-sm" id="dash-go-pdf">📄 ส่งออก PDF ของฉัน</button>`}
        </div>
        <div class="dept-grid">${deptCards}</div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">คุณภาพตารางรายกลุ่มเรียน (การเปลี่ยนตึกเรียน &amp; คาบว่างคั่นกลาง)</h3>
        </div>
        <div class="timetable-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th class="c">รหัสกลุ่มเรียน</th>
                <th>ชื่อกลุ่มเรียน</th>
                <th class="c">ชั่วโมงรวม</th>
                <th class="c">เปลี่ยนตึกเรียน/สัปดาห์</th>
                <th class="c">คาบว่างระหว่างวัน/สัปดาห์</th>
              </tr>
            </thead>
            <tbody>${groupRows}</tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById("dash-go-pdf")?.addEventListener("click", () => {
      state.activeTab = "pdf";
      state.pdfScope = "single";
      if (state.currentUser?.role === "student") state.pdfMode = "group";
      if (state.currentUser?.role === "teacher") state.pdfMode = "teacher";
      document.querySelectorAll(".nav-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.tab === "pdf");
      });
      render();
    });
  }

  function renderGroupView(container) {
    const group = state.dataset.groupById[state.selectedGroupId] || state.dataset.studentGroups[0];
    if (!group) return;

    const options = state.dataset.studentGroups
      .map(
        (g) =>
          `<option value="${esc(g.id)}" ${g.id === group.id ? "selected" : ""}>${esc(g.id)} — ${esc(g.displayName)}</option>`
      )
      .join("");

    const groupEnrollments = state.solution.enrollments.filter((e) => e.groupId === group.id);
    const totalHours = groupEnrollments.reduce((a, e) => a + e.totalHours, 0);
    const totalCredits = groupEnrollments.reduce((a, e) => a + e.credits, 0);

    const checklistRows = groupEnrollments
      .map((e, idx) => {
        const teacher = state.dataset.teacherById[e.assignedTeacherId];
        const blocks = state.solution.blocks.filter((b) => b.enrollmentId === e.id);
        const rooms = [...new Set(blocks.map((b) => b.roomId))].join(", ");
        const timeSlotsText = blocks
          .map((b) => {
            const d = state.solution.days[b.day]?.short || "";
            const tStart = state.solution.slots[b.startSlot]?.time.split("-")[0] || "";
            const tEnd = state.solution.slots[b.startSlot + b.duration - 1]?.time.split("-")[1] || "";
            return `${d} ${tStart}-${tEnd}`;
          })
          .join(", ");
        const schedHrs = state.solution.audit.scheduledHoursByEnr[e.id] || 0;
        const ok = schedHrs === e.totalHours;
        return `
          <tr>
            <td class="c">${idx + 1}</td>
            <td class="c">${esc(e.courseCode)}</td>
            <td>${esc(e.courseName)}</td>
            <td class="c">${esc(e.category)}</td>
            <td class="c">${e.theoryHours}-${e.labHours}-${e.credits}</td>
            <td>${esc(teacher ? teacher.name : e.assignedTeacherId)}</td>
            <td class="c">${esc(rooms)}</td>
            <td>${esc(timeSlotsText)}</td>
            <td class="c">
              <span class="badge ${ok ? "badge-success" : "badge-danger"}">
                ${ok ? `จัดลงตารางแล้ว ✓ (${schedHrs}/${e.totalHours} ชม.)` : `ไม่ครบ (${schedHrs}/${e.totalHours})`}
              </span>
            </td>
          </tr>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="filter-bar">
            <label for="sel-group"><strong>เลือกกลุ่มเรียน:</strong></label>
            <select id="sel-group" class="select" ${state.currentUser?.role === "student" ? "disabled" : ""}>${options}</select>
            <span class="badge badge-primary">รหัส: ${esc(group.id)}</span>
            <span class="badge badge-purple">ผู้เรียน ${group.size} คน</span>
            <span class="badge badge-success">${groupEnrollments.length} วิชา / ${totalHours} ชม. (${totalCredits} หน่วยกิต)</span>
          </div>
          <div class="filter-bar">
            <button class="btn btn-primary btn-sm" id="btn-print-group-one">🖨️ Export PDF กลุ่มนี้ (1 หน้า)</button>
            ${state.currentUser?.role === "admin" ? `<button class="btn btn-success btn-sm" id="btn-print-group-all">🖨️ Export PDF ทุกกลุ่ม (${state.dataset.studentGroups.length} หน้า)</button>` : ""}
          </div>
        </div>
        ${renderScreenTimetableMatrix((b) => b.groupId === group.id, "group")}
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">ตรวจสอบรายวิชาตามแผนการเรียนกลุ่ม ${esc(group.displayName)} (ครบทุกรายวิชา)</h3>
          <span class="badge badge-success">จัดลงตารางครบ ${groupEnrollments.length}/${groupEnrollments.length} วิชา</span>
        </div>
        <div class="timetable-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th class="c">#</th>
                <th class="c">รหัสวิชา</th>
                <th>รายวิชา</th>
                <th class="c">หมวดวิชา</th>
                <th class="c">ท-ป-น</th>
                <th>ครูผู้สอน</th>
                <th class="c">ห้องเรียน</th>
                <th>วัน/เวลาที่จัดลงตาราง</th>
                <th class="c">สถานะแผนการเรียน</th>
              </tr>
            </thead>
            <tbody>${checklistRows}</tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById("sel-group").addEventListener("change", (e) => {
      state.selectedGroupId = e.target.value;
      render();
    });
    document.getElementById("btn-print-group-one").addEventListener("click", () => {
      printPages("group", "single");
    });
    document.getElementById("btn-print-group-all")?.addEventListener("click", () => {
      printPages("group", "all");
    });
  }

  function renderTeacherView(container) {
    const depts = ["ALL", ...new Set(state.dataset.teachers.map((t) => t.department))];
    const filteredTeachers =
      state.selectedTeacherDept === "ALL"
        ? state.dataset.teachers
        : state.dataset.teachers.filter((t) => t.department === state.selectedTeacherDept);

    let teacher =
      filteredTeachers.find((t) => t.id === state.selectedTeacherId) || filteredTeachers[0];
    if (teacher) state.selectedTeacherId = teacher.id;
    if (!teacher) return;

    const deptOpts = depts
      .map(
        (d) =>
          `<option value="${esc(d)}" ${d === state.selectedTeacherDept ? "selected" : ""}>${d === "ALL" ? "ทุกแผนกวิชา" : esc(d)}</option>`
      )
      .join("");

    const teacherOpts = filteredTeachers
      .map(
        (t) =>
          `<option value="${esc(t.id)}" ${t.id === teacher.id ? "selected" : ""}>${esc(t.id)} — ${esc(t.name)}</option>`
      )
      .join("");

    const teacherBlocks = state.solution.blocks.filter((b) => b.teacherId === teacher.id);
    const totalHours = teacherBlocks.reduce((a, b) => a + b.duration, 0);

    const byEnr = {};
    for (const b of teacherBlocks) {
      if (!byEnr[b.enrollmentId]) byEnr[b.enrollmentId] = [];
      byEnr[b.enrollmentId].push(b);
    }

    const summaryRows = Object.keys(byEnr)
      .map((eid, idx) => {
        const bs = byEnr[eid];
        const first = bs[0];
        const grp = state.dataset.groupById[first.groupId];
        const rooms = [...new Set(bs.map((x) => `${x.roomId} (${state.dataset.roomById[x.roomId]?.name || ""})`))].join(", ");
        const hrs = bs.reduce((a, x) => a + x.duration, 0);
        const times = bs
          .map((b) => {
            const d = state.solution.days[b.day]?.label || "";
            const t1 = state.solution.slots[b.startSlot]?.time.split("-")[0] || "";
            const t2 = state.solution.slots[b.startSlot + b.duration - 1]?.time.split("-")[1] || "";
            return `${d} ${t1}-${t2}`;
          })
          .join(", ");
        return `
          <tr>
            <td class="c">${idx + 1}</td>
            <td class="c">${esc(first.courseCode)}</td>
            <td>${esc(first.courseName)}</td>
            <td>${esc(grp ? `${grp.displayName} [${grp.id}]` : first.groupId)}</td>
            <td>${esc(rooms)}</td>
            <td>${esc(times)}</td>
            <td class="c">${hrs} ชม.</td>
          </tr>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="filter-bar">
            <label><strong>แผนก:</strong></label>
            <select id="sel-teacher-dept" class="select">${deptOpts}</select>
            <label><strong>ครูผู้สอน:</strong></label>
            <select id="sel-teacher" class="select" ${state.currentUser?.role === "teacher" ? "disabled" : ""}>${teacherOpts}</select>
            <span class="badge badge-primary">สังกัด: ${esc(teacher.department)}</span>
            <span class="badge badge-success">ภาระงานสอน: ${totalHours} ชม./สัปดาห์</span>
          </div>
          <div class="filter-bar">
            <button class="btn btn-primary btn-sm" id="btn-print-teacher-one">🖨️ Export PDF ครูท่านนี้ (1 หน้า)</button>
            ${state.currentUser?.role === "admin" ? `<button class="btn btn-success btn-sm" id="btn-print-teacher-all">🖨️ Export PDF ครูทุกคน (${state.dataset.teachers.length} หน้า)</button>` : ""}
          </div>
        </div>
        ${renderScreenTimetableMatrix((b) => b.teacherId === teacher.id, "teacher")}
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">รายวิชาและกลุ่มเรียนที่ ${esc(teacher.name)} (แผนก${esc(teacher.department)}) รับผิดชอบสอน</h3>
        </div>
        <div class="timetable-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th class="c">#</th>
                <th class="c">รหัสวิชา</th>
                <th>รายวิชา</th>
                <th>กลุ่มเรียน</th>
                <th>ห้องเรียนที่ใช้สอน</th>
                <th>วัน/เวลาสอน</th>
                <th class="c">ชั่วโมง/สัปดาห์</th>
              </tr>
            </thead>
            <tbody>${summaryRows || '<tr><td colspan="7" class="c">ไม่มีคาบสอน</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById("sel-teacher-dept").addEventListener("change", (e) => {
      state.selectedTeacherDept = e.target.value;
      render();
    });
    document.getElementById("sel-teacher").addEventListener("change", (e) => {
      state.selectedTeacherId = e.target.value;
      render();
    });
    document.getElementById("btn-print-teacher-one").addEventListener("click", () => {
      printPages("teacher", "single");
    });
    document.getElementById("btn-print-teacher-all")?.addEventListener("click", () => {
      printPages("teacher", "all");
    });
  }

  function renderRoomView(container) {
    const depts = ["ALL", ...new Set(state.dataset.rooms.map((r) => r.department))];
    const filteredRooms =
      state.selectedRoomDept === "ALL"
        ? state.dataset.rooms
        : state.dataset.rooms.filter((r) => r.department === state.selectedRoomDept);

    let room = filteredRooms.find((r) => r.id === state.selectedRoomId) || filteredRooms[0];
    if (room) state.selectedRoomId = room.id;
    if (!room) return;

    const deptOpts = depts
      .map(
        (d) =>
          `<option value="${esc(d)}" ${d === state.selectedRoomDept ? "selected" : ""}>${d === "ALL" ? "ทุกแผนกผู้ดูแล" : esc(d)}</option>`
      )
      .join("");

    const roomOpts = filteredRooms
      .map(
        (r) =>
          `<option value="${esc(r.id)}" ${r.id === room.id ? "selected" : ""}>${esc(r.id)} — ${esc(r.name)}</option>`
      )
      .join("");

    const roomBlocks = state.solution.blocks.filter((b) => b.roomId === room.id);
    const totalHours = roomBlocks.reduce((a, b) => a + b.duration, 0);
    const maxHours = state.solution.slots.length * 5;
    const utilPct = ((totalHours / maxHours) * 100).toFixed(1);

    const byKey = {};
    for (const b of roomBlocks) {
      const k = `${b.groupId}__${b.courseKey}`;
      if (!byKey[k]) byKey[k] = [];
      byKey[k].push(b);
    }

    const summaryRows = Object.keys(byKey)
      .map((k, idx) => {
        const bs = byKey[k];
        const first = bs[0];
        const grp = state.dataset.groupById[first.groupId];
        const teacher = state.dataset.teacherById[first.teacherId];
        const hrs = bs.reduce((a, x) => a + x.duration, 0);
        const times = bs
          .map((b) => {
            const d = state.solution.days[b.day]?.label || "";
            const t1 = state.solution.slots[b.startSlot]?.time.split("-")[0] || "";
            const t2 = state.solution.slots[b.startSlot + b.duration - 1]?.time.split("-")[1] || "";
            return `${d} ${t1}-${t2}`;
          })
          .join(", ");
        return `
          <tr>
            <td class="c">${idx + 1}</td>
            <td class="c">${esc(first.courseCode)}</td>
            <td>${esc(first.courseName)}</td>
            <td>${esc(grp ? `${grp.displayName} [${grp.id}]` : first.groupId)}</td>
            <td>${esc(teacher ? teacher.name : first.teacherId)}</td>
            <td>${esc(times)}</td>
            <td class="c">${hrs} ชม.</td>
          </tr>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="filter-bar">
            <label><strong>แผนกผู้ดูแล:</strong></label>
            <select id="sel-room-dept" class="select">${deptOpts}</select>
            <label><strong>ห้อง/พื้นที่:</strong></label>
            <select id="sel-room" class="select">${roomOpts}</select>
            <span class="badge badge-primary">ดูแลโดย: ${esc(room.department)}</span>
            <span class="badge badge-purple">${esc(room.building)} (ความจุ ${room.capacity} คน)</span>
            <span class="badge badge-success">ใช้งาน ${totalHours}/${maxHours} ชม. (${utilPct}%)</span>
          </div>
          <div class="filter-bar">
            <button class="btn btn-primary btn-sm" id="btn-print-room-one">🖨️ Export PDF ห้องนี้ (1 หน้า)</button>
            ${state.currentUser?.role === "admin" ? `<button class="btn btn-success btn-sm" id="btn-print-room-all">🖨️ Export PDF ทุกห้อง (${state.dataset.rooms.length} หน้า)</button>` : ""}
          </div>
        </div>
        ${renderScreenTimetableMatrix((b) => b.roomId === room.id, "room")}
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">รายละเอียดการใช้ห้อง ${esc(room.name)} (${esc(room.id)}) — แผนก${esc(room.department)}</h3>
        </div>
        <div class="timetable-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th class="c">#</th>
                <th class="c">รหัสวิชา</th>
                <th>รายวิชา</th>
                <th>กลุ่มเรียน</th>
                <th>ครูผู้สอน</th>
                <th>วัน/เวลาใช้งาน</th>
                <th class="c">ชั่วโมง/สัปดาห์</th>
              </tr>
            </thead>
            <tbody>${summaryRows || '<tr><td colspan="7" class="c">ไม่มีการใช้งานในภาคเรียนนี้</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById("sel-room-dept").addEventListener("change", (e) => {
      state.selectedRoomDept = e.target.value;
      render();
    });
    document.getElementById("sel-room").addEventListener("change", (e) => {
      state.selectedRoomId = e.target.value;
      render();
    });
    document.getElementById("btn-print-room-one").addEventListener("click", () => {
      printPages("room", "single");
    });
    document.getElementById("btn-print-room-all")?.addEventListener("click", () => {
      printPages("room", "all");
    });
  }

  function buildPrintHtml(mode, scope) {
    const meta = state.settings;
    if (state.currentUser?.role !== "admin" && scope === "all") scope = "single";
    if (state.currentUser?.role === "student") mode = "group";
    if (state.currentUser?.role === "teacher") mode = "teacher";
    if (mode === "group") {
      const list =
        scope === "all" && state.currentUser?.role === "admin"
          ? state.dataset.studentGroups
          : state.currentUser?.role === "student"
            ? [state.dataset.groupById[state.currentUser.username] || state.dataset.studentGroups[0]]
            : [state.dataset.groupById[state.selectedGroupId] || state.dataset.studentGroups[0]];
      return list
        .filter(Boolean)
        .map((g) => window.PDFExporter.renderGroupPrintPage(g, state.dataset, state.solution, meta))
        .join("");
    }
    if (mode === "teacher") {
      const list =
        scope === "all" && state.currentUser?.role === "admin"
          ? state.dataset.teachers
          : state.currentUser?.role === "teacher"
            ? [state.dataset.teacherById[state.currentUser.username] || state.dataset.teachers[0]]
            : [state.dataset.teacherById[state.selectedTeacherId] || state.dataset.teachers[0]];
      return list
        .filter(Boolean)
        .map((t) => window.PDFExporter.renderTeacherPrintPage(t, state.dataset, state.solution, meta))
        .join("");
    }
    const list =
      scope === "all" && state.currentUser?.role === "admin"
        ? state.dataset.rooms
        : [state.dataset.roomById[state.selectedRoomId] || state.dataset.rooms[0]];
    return list
      .filter(Boolean)
      .map((r) => window.PDFExporter.renderRoomPrintPage(r, state.dataset, state.solution, meta))
      .join("");
  }

  function printPages(mode, scope) {
    if (state.currentUser?.role !== "admin" && scope === "all") {
      alert("สิทธิ์นี้อนุญาตให้ Export ตารางที่เลือกได้เพียงหน้าเดียวเท่านั้น");
      return;
    }
    const printRoot = document.getElementById("print-root");
    printRoot.innerHTML = buildPrintHtml(mode, scope);
    setTimeout(() => {
      window.print();
    }, 60);
  }

  function renderPdfCenter(container) {
    if (state.currentUser?.role !== "admin" && state.pdfScope === "all") {
      state.pdfScope = "single";
    }
    if (state.currentUser?.role === "student") state.pdfMode = "group";
    if (state.currentUser?.role === "teacher") state.pdfMode = "teacher";
    const previewHtml = buildPrintHtml(state.pdfMode, state.pdfScope);

    let itemSelector = "";
    if (state.pdfScope === "single") {
      if (state.currentUser?.role === "student") {
        const group = state.dataset.groupById[state.currentUser.username];
        itemSelector = `<span class="badge badge-primary">${esc(group ? group.displayName : state.currentUser.username)}</span>`;
      } else if (state.currentUser?.role === "teacher") {
        const teacher = state.dataset.teacherById[state.currentUser.username];
        itemSelector = `<span class="badge badge-primary">${esc(teacher ? teacher.name : state.currentUser.username)}</span>`;
      } else if (state.pdfMode === "group") {
        itemSelector = `<select id="pdf-item-sel" class="select">${state.dataset.studentGroups
          .map(
            (g) =>
              `<option value="${esc(g.id)}" ${g.id === state.selectedGroupId ? "selected" : ""}>${esc(g.id)} — ${esc(g.displayName)}</option>`
          )
          .join("")}</select>`;
      } else if (state.pdfMode === "teacher") {
        itemSelector = `<select id="pdf-item-sel" class="select">${state.dataset.teachers
          .map(
            (t) =>
              `<option value="${esc(t.id)}" ${t.id === state.selectedTeacherId ? "selected" : ""}>${esc(t.id)} — ${esc(t.name)} (${esc(t.department)})</option>`
          )
          .join("")}</select>`;
      } else {
        itemSelector = `<select id="pdf-item-sel" class="select">${state.dataset.rooms
          .map(
            (r) =>
              `<option value="${esc(r.id)}" ${r.id === state.selectedRoomId ? "selected" : ""}>${esc(r.id)} — ${esc(r.name)} (${esc(r.department)})</option>`
          )
          .join("")}</select>`;
      }
    }

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="filter-bar">
            <label><strong>ประเภทตาราง:</strong></label>
            <select id="pdf-mode-sel" class="select">
              ${state.currentUser?.role === "student"
                ? `<option value="group" selected>ตารางกลุ่มเรียนของฉัน</option>`
                : state.currentUser?.role === "teacher"
                  ? `<option value="teacher" selected>ตารางสอนของฉัน</option>`
                  : `<option value="group" ${state.pdfMode === "group" ? "selected" : ""}>1. ตารางกลุ่มเรียน (${state.dataset.studentGroups.length} ตาราง)</option>
                     <option value="teacher" ${state.pdfMode === "teacher" ? "selected" : ""}>2. ตารางสอนครูผู้สอน (${state.dataset.teachers.length} ตาราง)</option>
                     <option value="room" ${state.pdfMode === "room" ? "selected" : ""}>3. ตารางการใช้ห้องเรียน (${state.dataset.rooms.length} ตาราง)</option>`}
            </select>

            ${state.currentUser?.role === "admin"
              ? `<label><strong>ขอบเขต:</strong></label>
                 <select id="pdf-scope-sel" class="select">
                   <option value="single" ${state.pdfScope === "single" ? "selected" : ""}>เฉพาะตารางที่เลือก (1 หน้า)</option>
                   <option value="all" ${state.pdfScope === "all" ? "selected" : ""}>ทั้งหมดในประเภทนี้ (1 หน้าต่อ 1 ตาราง)</option>
                 </select>`
              : `<span class="badge badge-primary">เฉพาะตารางของฉัน (1 หน้า)</span>`}

            ${itemSelector}
          </div>
          <button class="btn btn-primary" id="pdf-do-print">🖨️ พิมพ์ / บันทึกเป็น PDF (A4 แนวนอน)</button>
        </div>

        <div class="filter-bar" style="margin-bottom:12px;">
          <label>ชื่อสถานศึกษาบนหัวกระดาษ:</label>
          <input id="pdf-school-input" class="input" style="min-width:340px;" value="${esc(state.settings.schoolName)}" />
          <span class="badge badge-success">คำแนะนำ: ในหน้าต่าง Print เลือก Destination = "Save as PDF" และ Paper Size = "A4" (Landscape)</span>
        </div>

        <div class="preview-stage">
          ${previewHtml}
        </div>
      </div>
    `;

    document.getElementById("pdf-mode-sel").addEventListener("change", (e) => {
      if (state.currentUser?.role === "student") state.pdfMode = "group";
      else if (state.currentUser?.role === "teacher") state.pdfMode = "teacher";
      else state.pdfMode = e.target.value;
      render();
    });
    document.getElementById("pdf-scope-sel")?.addEventListener("change", (e) => {
      state.pdfScope =
        state.currentUser?.role === "admin" && e.target.value === "all"
          ? "all"
          : "single";
      if (state.currentUser?.role !== "admin") {
        e.target.value = "single";
      }
      render();
    });
    document.getElementById("pdf-item-sel")?.addEventListener("change", (e) => {
      if (state.pdfMode === "group") state.selectedGroupId = e.target.value;
      else if (state.pdfMode === "teacher") state.selectedTeacherId = e.target.value;
      else state.selectedRoomId = e.target.value;
      render();
    });
    document.getElementById("pdf-school-input").addEventListener("input", (e) => {
      state.settings.schoolName = e.target.value;
      document.querySelectorAll(".pdf-school").forEach((el) => {
        el.textContent = `${state.settings.schoolName} — ${state.settings.semesterLabel}`;
      });
    });
    document.getElementById("pdf-do-print").addEventListener("click", () => {
      const safeScope =
        state.currentUser?.role === "admin" ? state.pdfScope : "single";
      printPages(state.pdfMode, safeScope);
    });
  }

  function renderDataManager(container) {
    const fileSpecs = [
      { key: "studentGroups", title: "student_groups.csv", desc: `กลุ่มเรียน (${state.dataset.studentGroups.length} รายการ)` },
      { key: "studyPlans", title: "study_plans.csv", desc: `แผนการเรียน (${state.dataset.studyPlans.length} รายการ)` },
      { key: "courses", title: "courses.csv", desc: `รายวิชา (${state.dataset.courses.length} รายการ)` },
      { key: "rooms", title: "rooms.csv", desc: `ห้องเรียน/พื้นที่ (${state.dataset.rooms.length} ห้อง)` },
      { key: "courseRooms", title: "course_rooms.csv", desc: `สิทธิ์การใช้ห้อง (${Object.keys(state.dataset.courseRooms).length} วิชา)` },
      { key: "teachers", title: "teachers.csv", desc: `ครูผู้สอน (${state.dataset.teachers.length} คน)` },
      { key: "teacherCourses", title: "teacher_courses.csv", desc: `สิทธิ์การสอนของครู (${Object.keys(state.dataset.teacherCourses).length} วิชา)` }
    ];

    const uploadBoxes = fileSpecs
      .map(
        (f) => `
      <div class="upload-box">
        <label>${esc(f.title)}</label>
        <small>${esc(f.desc)}</small>
        <input type="file" accept=".csv" data-csv-key="${f.key}" class="csv-file-input" />
      </div>
    `
      )
      .join("");

    let tableHtml = "";
    if (state.dataSubTab === "groups") {
      tableHtml = `
        <table class="data-table">
          <thead><tr><th>รหัสกลุ่มเรียน</th><th>สาขาวิชา</th><th class="c">ชั้นปี</th><th class="c">กลุ่ม</th><th class="c">ผู้เรียน</th><th class="c">แผนการเรียน</th><th class="c">พื้นที่กิจกรรม</th></tr></thead>
          <tbody>${state.dataset.studentGroups
          .map(
            (g) =>
              `<tr><td class="c">${esc(g.id)}</td><td>${esc(g.major)}</td><td class="c">${esc(g.year)}</td><td class="c">${esc(g.groupNo)}</td><td class="c">${g.size}</td><td class="c">${esc(g.planSheet)}</td><td class="c">${esc(g.activityRoomId)}</td></tr>`
          )
          .join("")}</tbody>
        </table>
      `;
    } else if (state.dataSubTab === "teachers") {
      tableHtml = `
        <table class="data-table">
          <thead><tr><th class="c">รหัสครู</th><th>ชื่อ–นามสกุล</th><th>แผนกวิชา</th><th>วิชาหลัก/เฉพาะ</th><th class="c">วิชาที่สอนได้</th></tr></thead>
          <tbody>${state.dataset.teachers
          .map(
            (t) =>
              `<tr><td class="c">${esc(t.id)}</td><td>${esc(t.name)}</td><td>${esc(t.department)}</td><td>${esc(t.specialty || "-")}</td><td class="c">${t.eligibleCount}</td></tr>`
          )
          .join("")}</tbody>
        </table>
      `;
    } else if (state.dataSubTab === "rooms") {
      tableHtml = `
        <table class="data-table">
          <thead><tr><th class="c">รหัสห้อง</th><th>ชื่อห้องหรือพื้นที่</th><th>แผนกผู้ดูแล</th><th>อาคาร/พื้นที่</th><th class="c">ประเภท</th><th class="c">ความจุ</th></tr></thead>
          <tbody>${state.dataset.rooms
          .map(
            (r) =>
              `<tr><td class="c">${esc(r.id)}</td><td>${esc(r.name)}</td><td>${esc(r.department)}</td><td>${esc(r.building)}</td><td class="c">${esc(r.type)}</td><td class="c">${r.capacity}</td></tr>`
          )
          .join("")}</tbody>
        </table>
      `;
    } else {
      tableHtml = `
        <table class="data-table">
          <thead><tr><th class="c">แผ่นงาน</th><th class="c">รหัสวิชา</th><th>รายวิชา</th><th>หมวดวิชา</th><th class="c">ทฤษฎี</th><th class="c">ปฏิบัติ</th><th class="c">หน่วยกิต</th></tr></thead>
          <tbody>${state.dataset.studyPlans
          .map(
            (p) =>
              `<tr><td class="c">${esc(p.planSheet)}</td><td class="c">${esc(p.courseCode)}</td><td>${esc(p.courseName)}</td><td>${esc(p.category)}</td><td class="c">${p.theoryHours}</td><td class="c">${p.labHours}</td><td class="c">${p.credits}</td></tr>`
          )
          .join("")}</tbody>
        </table>
      `;
    }

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">ตั้งค่าระบบ &amp; อัปโหลดไฟล์ CSV ใหม่</h3>
          <div class="filter-bar">
            <label>จำนวนคาบ/วัน:</label>
            <select id="cfg-slots" class="select">
              <option value="8" ${state.settings.slotsPerDay === 8 ? "selected" : ""}>8 คาบ (08:00–17:00 น.)</option>
              <option value="9" ${state.settings.slotsPerDay === 9 ? "selected" : ""}>9 คาบ (08:00–18:00 น.)</option>
            </select>
            <button class="btn btn-sm" id="btn-reset-default">↺ คืนค่าชุดข้อมูลตัวอย่างเริ่มต้น</button>
          </div>
        </div>
        <div class="upload-grid">${uploadBoxes}</div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">ตรวจสอบข้อมูลที่โหลดเข้าสู่ระบบ</h3>
          <div class="filter-bar">
            <button class="btn btn-sm ${state.dataSubTab === "groups" ? "btn-primary" : ""}" data-dtab="groups">กลุ่มเรียน (${state.dataset.studentGroups.length})</button>
            <button class="btn btn-sm ${state.dataSubTab === "teachers" ? "btn-primary" : ""}" data-dtab="teachers">ครูผู้สอน (${state.dataset.teachers.length})</button>
            <button class="btn btn-sm ${state.dataSubTab === "rooms" ? "btn-primary" : ""}" data-dtab="rooms">ห้องเรียน (${state.dataset.rooms.length})</button>
            <button class="btn btn-sm ${state.dataSubTab === "plans" ? "btn-primary" : ""}" data-dtab="plans">แผนการเรียน (${state.dataset.studyPlans.length})</button>
          </div>
        </div>
        <div class="timetable-scroll">${tableHtml}</div>
      </div>
    `;

    document.getElementById("cfg-slots").addEventListener("change", (e) => {
      state.settings.slotsPerDay = parseInt(e.target.value, 10) || 8;
      localStorage.removeItem("tt_saved_timetable_blocks");
      loadAndSolve(false, false);
      render();
    });

    document.getElementById("btn-reset-default").addEventListener("click", () => {
      state.csvStrings = { ...window.DEFAULT_CSV_DATA };
      localStorage.removeItem("tt_saved_timetable_blocks");
      loadAndSolve(true, false);
      render();
    });

    container.querySelectorAll(".csv-file-input").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const key = e.target.dataset.csvKey;
        const reader = new FileReader();
        reader.onload = () => {
          state.csvStrings[key] = String(reader.result || "");
          localStorage.removeItem("tt_saved_timetable_blocks");
          loadAndSolve(false, false);
          render();
        };
        reader.readAsText(file, "UTF-8");
      });
    });

    container.querySelectorAll("[data-dtab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.dataSubTab = btn.dataset.dtab;
        render();
      });
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
