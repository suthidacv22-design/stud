/**
 * Builds strict 1-page A4 Landscape print sheets for Group, Teacher, and Room timetables.
 */
window.PDFExporter = (function () {
  "use strict";

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildGridLookup(blocks, filterFn, slotsCount) {
    // grid[day][slot] = { block, isStart, span }
    const raw = Array.from({ length: 5 }, () => Array(slotsCount).fill(null));
    const filtered = blocks.filter(filterFn);
    for (const b of filtered) {
      for (let s = b.startSlot; s < b.startSlot + b.duration; s++) {
        raw[b.day][s] = b;
      }
    }
    return { raw, filtered };
  }

  function renderGridCells(dayRow, slots, dataset, mode) {
    const cells = [];
    let s = 0;
    while (s < slots.length) {
      // Insert lunch separator column before slot 4 (12:00-13:00)
      if (s === 4) {
        cells.push('<td class="pdf-lunch-col"></td>');
      }
      const b = dayRow[s];
      if (!b) {
        cells.push('<td class="pdf-empty-cell"></td>');
        s++;
        continue;
      }
      let span = 1;
      while (
        s + span < slots.length &&
        !(s < 4 && s + span >= 4) && // do not span across lunch column
        dayRow[s + span] &&
        dayRow[s + span].id === b.id
      ) {
        span++;
      }

      const teacher = dataset.teacherById[b.teacherId];
      const room = dataset.roomById[b.roomId];
      const group = dataset.groupById[b.groupId];
      const catClass = b.isActivity
        ? "pdf-cat-activity"
        : b.labHours > 0
        ? "pdf-cat-lab"
        : "pdf-cat-theory";

      let subLine1 = "";
      let subLine2 = "";
      if (mode === "group") {
        subLine1 = `ครู: ${esc(teacher ? teacher.name : b.teacherId)}`;
        subLine2 = `ห้อง: ${esc(b.roomId)} (${esc(room ? room.name : "")})`;
      } else if (mode === "teacher") {
        subLine1 = `กลุ่ม: ${esc(group ? `${group.planSheet} (${group.id})` : b.groupId)}`;
        subLine2 = `ห้อง: ${esc(b.roomId)} (${esc(room ? room.name : "")})`;
      } else {
        subLine1 = `กลุ่ม: ${esc(group ? `${group.planSheet} (${group.id})` : b.groupId)}`;
        subLine2 = `ครู: ${esc(teacher ? teacher.name : b.teacherId)}`;
      }

      cells.push(`
        <td class="pdf-filled-cell ${catClass}" colspan="${span}">
          <div class="pdf-cell-code">${esc(b.courseCode)} <span class="pdf-hrs">(${span} ชม.)</span></div>
          <div class="pdf-cell-name">${esc(b.courseName)}</div>
          <div class="pdf-cell-meta">${subLine1}</div>
          <div class="pdf-cell-meta">${subLine2}</div>
        </td>
      `);
      s += span;
    }
    return cells.join("");
  }

  function renderTimeHeader(slots) {
    const ths = ['<th class="pdf-day-col">วัน / เวลา</th>'];
    for (let i = 0; i < slots.length; i++) {
      if (i === 4) {
        ths.push('<th class="pdf-lunch-head">12:00<br/>13:00</th>');
      }
      ths.push(
        `<th class="pdf-slot-head">คาบ ${slots[i].period}<br/><span>${slots[i].time}</span></th>`
      );
    }
    return ths.join("");
  }

    function renderGroupPrintPage(group, dataset, solution, meta) {
          const slots = solution.slots;
          const { raw } = buildGridLookup(
                  solution.blocks,
                  (b) => b.groupId === group.id,
                  slots.length
                );

          const groupEnrollments = solution.enrollments.filter((e) => e.groupId === group.id);
          const totalHours = groupEnrollments.reduce((acc, e) => acc + e.totalHours, 0);
          const totalCredits = groupEnrollments.reduce((acc, e) => acc + e.credits, 0);
          const samplePlan = groupEnrollments[0];
          const termLabel = samplePlan
            ? `ภาคเรียนที่ ${samplePlan.semester} ปีการศึกษา ${samplePlan.academicYear}`
                  : meta.semesterLabel;

          const rowsHtml = solution.days
            .map((d, idx) => {
                      return `<tr>
                                <td class="pdf-day-cell">${esc(d.label)}</td>
                                          ${renderGridCells(raw[idx], slots, dataset, "group")}
                                                  </tr>`;
            })
            .join("");

          const summaryRows = groupEnrollments
            .map((e, i) => {
                      const teacher = dataset.teacherById[e.assignedTeacherId];
                      const blocksForEnr = solution.blocks.filter((b) => b.enrollmentId === e.id);
                      const roomList = [...new Set(blocksForEnr.map((b) => b.roomId))].join(", ");
                      const schedHrs = solution.audit.scheduledHoursByEnr[e.id] || 0;
                      const ok = schedHrs === e.totalHours;
                      return `<tr>
                                <td class="pdf-group-course-cell">
                                            <div><span class="pdf-group-course-index">${i + 1}.</span> <b>${esc(e.courseCode)}</b> ${esc(e.courseName)}</div>
                                                        <div class="pdf-group-course-meta">${esc(teacher ? teacher.name : e.assignedTeacherId)} · ห้อง ${esc(roomList || "—")}</div>
                                                                  </td>
                                                                            <td class="c">
                                                                                        <div>${e.theoryHours}-${e.labHours}-${e.credits}</div>
                                                                                                    <div class="${ok ? "pdf-group-status-complete" : "pdf-group-status-missing"}">${ok ? `ครบ ${schedHrs}/${e.totalHours}` : `ขาด ${schedHrs}/${e.totalHours}`}</div>
                                                                                                              </td>
                                                                                                                      </tr>`;
            })
            .join("");

          return `
                <section class="print-page pdf-group-print-page">
                        <div class="pdf-header">
                                  <div class="pdf-title-block">
                                              <div class="pdf-school">${esc(meta.schoolName)} — ${esc(termLabel)}</div>
                                                          <h2 class="pdf-title">ตารางเรียนกลุ่มเรียน: ${esc(group.displayName)} | รหัสกลุ่มเรียน: ${esc(group.id)}</h2>
                                                                    </div>
                                                                              <div class="pdf-badges">
                                                                                          <span>สาขาวิชา: <b>${esc(group.major)}</b></span>
                                                                                                      <span>จำนวนผู้เรียน: <b>${group.size} คน</b></span>
                                                                                                                  <span>รวม: <b>${groupEnrollments.length} วิชา / ${totalHours} ชม./สัปดาห์ (${totalCredits} หน่วยกิต)</b></span>
                                                                                                                            </div>
                                                                                                                                    </div>
                                                                                                                                    
                                                                                                                                            <div class="pdf-group-layout">
                                                                                                                                                      <div class="pdf-group-grid-wrap">
                                                                                                                                                                  <table class="pdf-grid-table">
                                                                                                                                                                                <thead><tr>${renderTimeHeader(slots)}</tr></thead>
                                                                                                                                                                                              <tbody>${rowsHtml}</tbody>
                                                                                                                                                                                                          </table>
                                                                                                                                                                                                                    </div>
                                                                                                                                                                                                                              <aside class="pdf-group-summary-panel">
                                                                                                                                                                                                                                          <div class="pdf-section-label">สรุปรายวิชาตามแผนการเรียน (ครบทุกรายวิชา)</div>
                                                                                                                                                                                                                                                      <table class="pdf-summary-table pdf-group-summary-table">
                                                                                                                                                                                                                                                                    <thead>
                                                                                                                                                                                                                                                                                    <tr>
                                                                                                                                                                                                                                                                                                      <th>รายวิชา / ครู / ห้อง</th>
                                                                                                                                                                                                                                                                                                                        <th>ท-ป-น / สถานะ</th>
                                                                                                                                                                                                                                                                                                                                        </tr>
                                                                                                                                                                                                                                                                                                                                                      </thead>
                                                                                                                                                                                                                                                                                                                                                                    <tbody>${summaryRows}</tbody>
                                                                                                                                                                                                                                                                                                                                                                                </table>
                                                                                                                                                                                                                                                                                                                                                                                          </aside>
                                                                                                                                                                                                                                                                                                                                                                                                  </div>
                                                                                                                                                                                                                                                                                                                                                                                                  
                                                                                                                                                                                                                                                                                                                                                                                                          <div class="pdf-sign-box pdf-group-sign-box">
                                                                                                                                                                                                                                                                                                                                                                                                                    <div class="pdf-sign-item"><div class="pdf-sign-line"></div><div>ผู้จัดทำตารางสอน</div></div>
                                                                                                                                                                                                                                                                                                                                                                                                                              <div class="pdf-sign-item"><div class="pdf-sign-line"></div><div>หัวหน้าแผนกวิชา${esc(group.major)}</div></div>
                                                                                                                                                                                                                                                                                                                                                                                                                                        <div class="pdf-sign-item"><div class="pdf-sign-line"></div><div>รองผู้อำนวยการฝ่ายวิชาการ</div></div>
                                                                                                                                                                                                                                                                                                                                                                                                                                                </div>
                                                                                                                                                                                                                                                                                                                                                                                                                                                      </section>
                                                                                                                                                                                                                                                                                                                                                                                                                                                          `;
    }

  
    }

  function renderTeacherPrintPage(teacher, dataset, solution, meta) {
    const slots = solution.slots;
    const { raw, filtered } = buildGridLookup(
      solution.blocks,
      (b) => b.teacherId === teacher.id,
      slots.length
    );

    const totalHours = filtered.reduce((acc, b) => acc + b.duration, 0);
    const byEnrollment = {};
    for (const b of filtered) {
      if (!byEnrollment[b.enrollmentId]) byEnrollment[b.enrollmentId] = [];
      byEnrollment[b.enrollmentId].push(b);
    }

    const rowsHtml = solution.days
      .map((d, idx) => {
        return `<tr>
          <td class="pdf-day-cell">${esc(d.label)}</td>
          ${renderGridCells(raw[idx], slots, dataset, "teacher")}
        </tr>`;
      })
      .join("");

    const summaryRows = Object.keys(byEnrollment)
      .map((eid, i) => {
        const bs = byEnrollment[eid];
        const first = bs[0];
        const group = dataset.groupById[first.groupId];
        const rooms = [...new Set(bs.map((x) => x.roomId))].join(", ");
        const hrs = bs.reduce((a, x) => a + x.duration, 0);
        return `<tr>
          <td class="c">${i + 1}</td>
          <td class="c">${esc(first.courseCode)}</td>
          <td>${esc(first.courseName)}</td>
          <td>${esc(group ? `${group.displayName} [${group.id}]` : first.groupId)}</td>
          <td class="c">${esc(rooms)}</td>
          <td class="c">${hrs} ชม.</td>
        </tr>`;
      })
      .join("");

    return `
      <section class="print-page">
        <div class="pdf-header">
          <div class="pdf-title-block">
            <div class="pdf-school">${esc(meta.schoolName)} — ${esc(meta.semesterLabel)}</div>
            <h2 class="pdf-title">ตารางสอนครูผู้สอน: ${esc(teacher.name)} (${esc(teacher.id)})</h2>
          </div>
          <div class="pdf-badges">
            <span>แผนกวิชาสังกัด: <b>${esc(teacher.department)}</b></span>
            <span>กลุ่มวิชาหลัก: <b>${esc(teacher.specialty || "-")}</b></span>
            <span>ภาระงานสอนรวม: <b>${totalHours} ชม./สัปดาห์</b></span>
          </div>
        </div>

        <table class="pdf-grid-table">
          <thead><tr>${renderTimeHeader(slots)}</tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>

        <div class="pdf-bottom-split">
          <div class="pdf-summary-wrap">
            <div class="pdf-section-label">รายการวิชาและกลุ่มเรียนที่รับผิดชอบสอน (${Object.keys(byEnrollment).length} กลุ่มวิชา / รวม ${totalHours} ชม.)</div>
            <table class="pdf-summary-table">
              <thead>
                <tr>
                  <th style="width:24px">#</th>
                  <th style="width:76px">รหัสวิชา</th>
                  <th>ชื่อรายวิชา</th>
                  <th style="width:185px">กลุ่มเรียนที่สอน</th>
                  <th style="width:80px">ห้องเรียน</th>
                  <th style="width:58px">ชั่วโมง</th>
                </tr>
              </thead>
              <tbody>${summaryRows || '<tr><td colspan="6" class="c">ไม่มีคาบสอนในภาคเรียนนี้</td></tr>'}</tbody>
            </table>
          </div>
          <div class="pdf-sign-box">
            <div class="pdf-sign-item"><div class="pdf-sign-line"></div><div>ลงชื่อครูผู้สอน (${esc(teacher.name)})</div></div>
            <div class="pdf-sign-item"><div class="pdf-sign-line"></div><div>หัวหน้าแผนกวิชา${esc(teacher.department)}</div></div>
            <div class="pdf-sign-item"><div class="pdf-sign-line"></div><div>รองผู้อำนวยการฝ่ายวิชาการ</div></div>
          </div>
        </div>
      </section>
    `;
  }

  function renderRoomPrintPage(room, dataset, solution, meta) {
    const slots = solution.slots;
    const { raw, filtered } = buildGridLookup(
      solution.blocks,
      (b) => b.roomId === room.id,
      slots.length
    );

    const totalHours = filtered.reduce((acc, b) => acc + b.duration, 0);
    const maxSlots = slots.length * 5;
    const utilPct = ((totalHours / maxSlots) * 100).toFixed(1);

    const byKey = {};
    for (const b of filtered) {
      const k = `${b.groupId}__${b.courseKey}`;
      if (!byKey[k]) byKey[k] = [];
      byKey[k].push(b);
    }

    const rowsHtml = solution.days
      .map((d, idx) => {
        return `<tr>
          <td class="pdf-day-cell">${esc(d.label)}</td>
          ${renderGridCells(raw[idx], slots, dataset, "room")}
        </tr>`;
      })
      .join("");

    const summaryRows = Object.keys(byKey)
      .map((k, i) => {
        const bs = byKey[k];
        const first = bs[0];
        const group = dataset.groupById[first.groupId];
        const teacher = dataset.teacherById[first.teacherId];
        const hrs = bs.reduce((a, x) => a + x.duration, 0);
        return `<tr>
          <td class="c">${i + 1}</td>
          <td class="c">${esc(first.courseCode)}</td>
          <td>
            <div>${esc(first.courseName)}</div>
            <div class="pdf-room-detail-sub">${esc(group ? `${group.displayName} [${group.id}]` : first.groupId)}</div>
            <div class="pdf-room-detail-sub">${esc(teacher ? teacher.name : first.teacherId)}</div>
          </td>
          <td class="c pdf-room-detail-hours">${hrs}</td>
        </tr>`;
      })
      .join("");

    return `
      <section class="print-page pdf-room-print-page">
        <div class="pdf-header">
          <div class="pdf-title-block">
            <div class="pdf-school">${esc(meta.schoolName)} — ${esc(meta.semesterLabel)}</div>
            <h2 class="pdf-title">ตารางการใช้ห้องเรียน/พื้นที่: ${esc(room.name)} (${esc(room.id)})</h2>
          </div>
          <div class="pdf-badges">
            <span>แผนกผู้ดูแล: <b>${esc(room.department)}</b></span>
            <span>อาคาร/พื้นที่: <b>${esc(room.building)}</b> (ความจุ ${room.capacity} คน)</span>
            <span>ชั่วโมงใช้งาน: <b>${totalHours}/${maxSlots} ชม. (${utilPct}%)</b></span>
          </div>
        </div>

        <div class="pdf-room-layout">
          <div class="pdf-room-grid-wrap">
            <table class="pdf-grid-table">
              <thead><tr>${renderTimeHeader(slots)}</tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          <aside class="pdf-room-detail-panel">
            <div class="pdf-section-label">รายการใช้ห้องเรียน/พื้นที่ทั้งหมด (${Object.keys(byKey).length} รายการ / รวม ${totalHours} ชม.)</div>
            <table class="pdf-room-detail-table">
              <thead>
                <tr>
                  <th style="width:24px">#</th>
                  <th style="width:76px">รหัสวิชา</th>
                  <th>รายวิชา / กลุ่ม / ครู</th>
                  <th style="width:38px">ชม.</th>
                </tr>
              </thead>
              <tbody>${summaryRows || '<tr><td colspan="4" class="c">ยังไม่มีการใช้งานในภาคเรียนนี้</td></tr>'}</tbody>
            </table>
            <div class="pdf-sign-box pdf-room-sign-box">
            <div class="pdf-sign-item"><div class="pdf-sign-line"></div><div>ผู้ดูแลห้องเรียน/พื้นที่</div></div>
            <div class="pdf-sign-item"><div class="pdf-sign-line"></div><div>หัวหน้าแผนกวิชา${esc(room.department)}</div></div>
            <div class="pdf-sign-item"><div class="pdf-sign-line"></div><div>รองผู้อำนวยการฝ่ายวิชาการ</div></div>
            </div>
          </aside>
        </div>
      </section>
    `;
  }

  return {
    renderGroupPrintPage,
    renderTeacherPrintPage,
    renderRoomPrintPage
  };
})();
