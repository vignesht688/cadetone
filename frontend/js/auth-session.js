// Shared browser session storage & circular navbar profile menu
window.AuthSession = {
  LEGACY_TOKEN_KEY: "ncc_od_token",
  USER_KEY: "ncc_od_user",
  CSRF_COOKIE_NAME: "cadetone_csrf",
  EMOJIS: [
    "🎖️",
    "🪖",
    "🛡️",
    "🦅",
    "⭐",
    "🦁",
    "🔥",
    "🎯",
    "🧑‍🎓",
    "👩‍🎓",
    "🧑‍✈️",
    "🚀",
    "⚡",
    "🏆",
    "🧭",
    "🫡",
  ],

  save(_token, user) {
    localStorage.removeItem(this.LEGACY_TOKEN_KEY);
    localStorage.setItem(this.USER_KEY, JSON.stringify(user));
  },

  getToken() {
    return null;
  },

  getUser() {
    try {
      const raw = localStorage.getItem(this.USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  getCsrfToken() {
    const prefix = `${this.CSRF_COOKIE_NAME}=`;
    for (const part of String(document.cookie || "").split(";")) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        try {
          return decodeURIComponent(trimmed.slice(prefix.length));
        } catch {
          return trimmed.slice(prefix.length);
        }
      }
    }
    return "";
  },

  apiFetch(url, options = {}) {
    const method = String(options.method || "GET").toUpperCase();
    const headers = new Headers(options.headers || {});
    if (["POST", "PATCH", "PUT", "DELETE"].includes(method)) {
      const csrf = this.getCsrfToken();
      if (csrf && !headers.has("X-CSRF-Token")) {
        headers.set("X-CSRF-Token", csrf);
      }
    }
    return fetch(url, {
      ...options,
      method,
      headers,
      credentials: "include",
    });
  },

  clear() {
    localStorage.removeItem(this.LEGACY_TOKEN_KEY);
    localStorage.removeItem(this.USER_KEY);
  },

  async logout(redirectTo) {
    try {
      if (window.APP_CONFIG?.API_BASE_URL) {
        await this.apiFetch(`${window.APP_CONFIG.API_BASE_URL}/auth/logout`, {
          method: "POST",
        });
      }
    } catch {
      // Clear client state even if network request fails
    } finally {
      this.clear();
      if (redirectTo) {
        window.location.href = redirectTo;
      }
    }
  },

  redirectForRole(role, prefix = "./") {
    if (role === "super_admin") {
      window.location.href = `${prefix}super-admin/dashboard.html`;
    } else if (role === "admin") {
      window.location.href = `${prefix}admin/dashboard.html`;
    } else {
      window.location.href = `${prefix}cadet-dashboard.html`;
    }
  },

  getRoleLinks(role) {
    if (role === "super_admin") {
      return [
        { icon: "fa-solid fa-shield-halved", label: "Super Admin Overview", href: "/super-admin/dashboard.html" },
        { icon: "fa-solid fa-users-gear", label: "Manage Admins", href: "/super-admin/manage-admins.html" },
        { icon: "fa-solid fa-user-check", label: "Cadets & Approvals", href: "/super-admin/cadets.html" },
        { icon: "fa-solid fa-gauge-high", label: "Admin Console", href: "/admin/dashboard.html" },
        { icon: "fa-solid fa-file-word", label: "Generate OD Form", href: "/admin/od-generator.html" },
      ];
    }
    if (role === "admin") {
      return [
        { icon: "fa-solid fa-gauge-high", label: "Admin Dashboard", href: "/admin/dashboard.html" },
        { icon: "fa-solid fa-users", label: "Approve & Manage Cadets", href: "/admin/cadets.html" },
        { icon: "fa-solid fa-calendar-days", label: "Events & Sessions", href: "/admin/events.html" },
        { icon: "fa-solid fa-camera", label: "Attendance & Face Scan", href: "/admin/attendance.html" },
        { icon: "fa-solid fa-file-word", label: "Generate OD Form", href: "/admin/od-generator.html" },
        { icon: "fa-solid fa-file-lines", label: "Attendance Reports", href: "/admin/report-generator.html" },
      ];
    }
    return [
      { icon: "fa-solid fa-id-card", label: "My Cadet Profile", href: "/cadet-dashboard.html" },
      { icon: "fa-solid fa-camera", label: "Face Enrollment", href: "/face-register.html" },
    ];
  },

  initProfileWidget() {
    const logoutBtn = document.getElementById("logoutBtn");
    const user = this.getUser();
    if (!logoutBtn || !user || !window.APP_CONFIG?.API_BASE_URL) return;
    if (document.getElementById("navProfileWrap")) return;

    const wrap = document.createElement("div");
    wrap.id = "navProfileWrap";
    wrap.className = "d-flex align-items-center position-relative ms-2";

    // Top-right circular avatar button
    const avatarBtn = document.createElement("button");
    avatarBtn.type = "button";
    avatarBtn.className =
      "btn btn-light rounded-circle p-0 d-flex align-items-center justify-content-center shadow-sm border";
    avatarBtn.style.width = "40px";
    avatarBtn.style.height = "40px";
    avatarBtn.title = "Account & Profile";

    const emojiSpan = document.createElement("span");
    emojiSpan.id = "navProfileEmoji";
    emojiSpan.style.fontSize = "1.35rem";
    emojiSpan.style.lineHeight = "1";
    emojiSpan.textContent = user.avatar_emoji || "🎖️";
    avatarBtn.appendChild(emojiSpan);

    // Floating Microsoft/Edge-style centered profile menu
    const menu = document.createElement("div");
    menu.className = "card shadow-lg border-0 position-absolute end-0 d-none";
    menu.style.top = "calc(100% + 10px)";
    menu.style.width = "300px";
    menu.style.zIndex = "1080";
    menu.style.borderRadius = "12px";

    const cardBody = document.createElement("div");
    cardBody.className = "card-body p-0 text-dark";

    // 1. Centered Avatar + Name + Email header
    const headerSection = document.createElement("div");
    headerSection.className = "text-center px-3 pt-3 pb-2 border-bottom";

    const bigAvatarWrap = document.createElement("button");
    bigAvatarWrap.type = "button";
    bigAvatarWrap.className =
      "btn btn-light rounded-circle border d-inline-flex align-items-center justify-content-center position-relative p-0 mb-2";
    bigAvatarWrap.style.width = "64px";
    bigAvatarWrap.style.height = "64px";
    bigAvatarWrap.style.fontSize = "2rem";
    bigAvatarWrap.title = "Click to change emoji";

    const bigEmoji = document.createElement("span");
    bigEmoji.textContent = user.avatar_emoji || "🎖️";
    const editDot = document.createElement("span");
    editDot.className =
      "position-absolute bottom-0 end-0 bg-primary text-white rounded-circle d-flex align-items-center justify-content-center";
    editDot.style.width = "20px";
    editDot.style.height = "20px";
    editDot.style.fontSize = "0.65rem";
    const editIcon = document.createElement("i");
    editIcon.className = "fa-solid fa-pen";
    editDot.appendChild(editIcon);
    bigAvatarWrap.appendChild(bigEmoji);
    bigAvatarWrap.appendChild(editDot);

    const titleEl = document.createElement("div");
    titleEl.className = "fw-bold fs-6 text-truncate";
    titleEl.textContent = user.display_name || user.email.split("@")[0];

    const emailEl = document.createElement("div");
    emailEl.className = "text-muted small text-truncate";
    emailEl.textContent = user.email;

    const badgeRow = document.createElement("div");
    badgeRow.className = "mt-1";
    const roleBadge = document.createElement("span");
    roleBadge.className = "badge text-bg-primary";
    roleBadge.textContent = String(user.role || "").replace("_", " ").toUpperCase();
    badgeRow.appendChild(roleBadge);
    if (user.register_number) {
      const regBadge = document.createElement("span");
      regBadge.className = "badge text-bg-light border text-dark ms-1";
      regBadge.textContent = user.register_number;
      badgeRow.appendChild(regBadge);
    }

    headerSection.appendChild(bigAvatarWrap);
    headerSection.appendChild(titleEl);
    headerSection.appendChild(emailEl);
    headerSection.appendChild(badgeRow);

    // 2. Action items list (settings + role navigation)
    const menuList = document.createElement("div");
    menuList.className = "py-1";

    function createMenuRow(iconClass, label, onClickOrHref) {
      const el = document.createElement(typeof onClickOrHref === "string" ? "a" : "button");
      if (typeof onClickOrHref === "string") {
        el.href = onClickOrHref;
      } else {
        el.type = "button";
        el.addEventListener("click", onClickOrHref);
      }
      el.className =
        "btn btn-link text-decoration-none text-dark w-100 text-start px-3 py-2 d-flex align-items-center gap-2 small rounded-0";
      el.style.fontSize = "0.88rem";
      el.addEventListener("mouseenter", () => el.classList.add("bg-light"));
      el.addEventListener("mouseleave", () => el.classList.remove("bg-light"));

      const ic = document.createElement("i");
      ic.className = `${iconClass} text-secondary`;
      ic.style.width = "18px";
      ic.style.textAlign = "center";

      const txt = document.createElement("span");
      txt.textContent = label;

      el.appendChild(ic);
      el.appendChild(txt);
      return el;
    }

    // Collapsible Emoji Picker Drawer
    const emojiDrawer = document.createElement("div");
    emojiDrawer.className = "px-3 py-2 bg-light border-top border-bottom d-none";
    const grid = document.createElement("div");
    grid.className = "d-flex flex-wrap gap-1 mb-1";
    const emojiStatus = document.createElement("div");
    emojiStatus.className = "small text-muted";

    const emojiButtons = [];
    const renderSelected = (activeEmoji) => {
      emojiSpan.textContent = activeEmoji;
      bigEmoji.textContent = activeEmoji;
      for (const btn of emojiButtons) {
        btn.className =
          btn.dataset.emoji === activeEmoji
            ? "btn btn-primary btn-sm p-1"
            : "btn btn-outline-secondary btn-sm p-1";
      }
    };

    for (const em of this.EMOJIS) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.emoji = em;
      b.style.width = "32px";
      b.style.height = "32px";
      b.style.fontSize = "1rem";
      b.textContent = em;
      b.addEventListener("click", async () => {
        emojiStatus.textContent = "Saving...";
        try {
          const res = await this.apiFetch(`${window.APP_CONFIG.API_BASE_URL}/auth/profile-emoji`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ avatar_emoji: em }),
          });
          const data = await res.json();
          if (!res.ok) {
            emojiStatus.textContent = data.error || "Failed.";
            return;
          }
          const current = this.getUser() || user;
          current.avatar_emoji = data.avatar_emoji;
          this.save(null, current);
          renderSelected(data.avatar_emoji);
          emojiStatus.textContent = "Saved!";
        } catch {
          emojiStatus.textContent = "Network error.";
        }
      });
      emojiButtons.push(b);
      grid.appendChild(b);
    }
    renderSelected(user.avatar_emoji || "🎖️");
    emojiDrawer.appendChild(grid);
    emojiDrawer.appendChild(emojiStatus);

    // Collapsible Change Password Drawer
    const pwdDrawer = document.createElement("form");
    pwdDrawer.className = "px-3 py-2 bg-light border-top border-bottom d-none";
    const curPwd = document.createElement("input");
    curPwd.type = "password";
    curPwd.required = true;
    curPwd.placeholder = "Current password";
    curPwd.className = "form-control form-control-sm mb-1";
    const newPwd = document.createElement("input");
    newPwd.type = "password";
    newPwd.required = true;
    newPwd.minLength = 8;
    newPwd.placeholder = "New password (min 8 chars)";
    newPwd.className = "form-control form-control-sm mb-2";
    const pwdSave = document.createElement("button");
    pwdSave.type = "submit";
    pwdSave.className = "btn btn-primary btn-sm w-100";
    pwdSave.textContent = "Update Password";
    const pwdStatus = document.createElement("div");
    pwdStatus.className = "small mt-1";

    pwdDrawer.appendChild(curPwd);
    pwdDrawer.appendChild(newPwd);
    pwdDrawer.appendChild(pwdSave);
    pwdDrawer.appendChild(pwdStatus);

    pwdDrawer.addEventListener("submit", async (e) => {
      e.preventDefault();
      pwdStatus.className = "small mt-1 text-muted";
      pwdStatus.textContent = "Updating...";
      try {
        const res = await this.apiFetch(`${window.APP_CONFIG.API_BASE_URL}/auth/change-password`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            current_password: curPwd.value,
            new_password: newPwd.value,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          pwdStatus.className = "small mt-1 text-danger";
          pwdStatus.textContent = data.error || "Update failed.";
          return;
        }
        pwdStatus.className = "small mt-1 text-success";
        pwdStatus.textContent = data.message;
        pwdDrawer.reset();
      } catch {
        pwdStatus.className = "small mt-1 text-danger";
        pwdStatus.textContent = "Network error.";
      }
    });

    const toggleEmoji = () => {
      pwdDrawer.classList.add("d-none");
      emojiDrawer.classList.toggle("d-none");
    };
    const togglePwd = () => {
      emojiDrawer.classList.add("d-none");
      pwdDrawer.classList.toggle("d-none");
    };

    bigAvatarWrap.addEventListener("click", toggleEmoji);
    menuList.appendChild(createMenuRow("fa-regular fa-face-smile", "Choose profile emoji", toggleEmoji));
    menuList.appendChild(emojiDrawer);
    menuList.appendChild(createMenuRow("fa-solid fa-key", "Change password", togglePwd));
    menuList.appendChild(pwdDrawer);

    // Role-specific shortcuts
    const divider = document.createElement("div");
    divider.className = "border-top my-1";
    menuList.appendChild(divider);

    for (const item of this.getRoleLinks(user.role)) {
      menuList.appendChild(createMenuRow(item.icon, item.label, item.href));
    }

    // Footer Sign out
    const parent = logoutBtn.parentElement;
    parent.insertBefore(wrap, logoutBtn);

    const footerDiv = document.createElement("div");
    footerDiv.className = "border-top p-2";
    logoutBtn.className = "btn btn-outline-danger btn-sm w-100";
    logoutBtn.textContent = "Sign out";
    footerDiv.appendChild(logoutBtn);

    cardBody.appendChild(headerSection);
    cardBody.appendChild(menuList);
    cardBody.appendChild(footerDiv);
    menu.appendChild(cardBody);

    avatarBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.classList.toggle("d-none");
    });
    menu.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => {
      menu.classList.add("d-none");
    });

    wrap.appendChild(avatarBtn);
    wrap.appendChild(menu);

    // Sync latest profile details & saved emoji from server
    this.apiFetch(`${window.APP_CONFIG.API_BASE_URL}/auth/me`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data || !data.user) return;
        const merged = { ...user, ...data.user };
        this.save(null, merged);
        titleEl.textContent = merged.display_name || merged.email.split("@")[0];
        renderSelected(merged.avatar_emoji || "🎖️");
      })
      .catch(() => {});
  },

  createFaceBadge(faceStatus, sampleCount = 0) {
    const badge = document.createElement("span");
    if (faceStatus === "active") {
      badge.className = "badge text-bg-success";
      badge.textContent = sampleCount > 0 ? `Enrolled (${sampleCount})` : "Enrolled";
    } else if (faceStatus === "re_enroll_required") {
      badge.className = "badge text-bg-warning";
      badge.textContent = "Re-enroll Required";
    } else {
      badge.className = "badge text-bg-secondary";
      badge.textContent = "Not Enrolled";
    }
    return badge;
  },
};

document.addEventListener("DOMContentLoaded", () => {
  window.AuthSession.initProfileWidget();
});
