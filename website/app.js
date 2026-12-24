// Subtle GPU-friendly ambient aurora shader-style canvas background
(function initAurora() {
  const canvas = document.getElementById("auroraCanvas");
  if (!canvas || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let w = 0;
  let h = 0;
  const resize = () => {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener("resize", resize);

  const blobs = [
    { x: 0.2, y: 0.18, r: 0.42, color: "rgba(59, 130, 246, 0.16)", sx: 0.00018, sy: 0.00014 },
    { x: 0.82, y: 0.25, r: 0.36, color: "rgba(16, 185, 129, 0.10)", sx: -0.00015, sy: 0.00017 },
    { x: 0.55, y: 0.78, r: 0.38, color: "rgba(245, 158, 11, 0.09)", sx: 0.00012, sy: -0.00015 },
  ];

  let t = 0;
  const render = () => {
    t += 16;
    ctx.clearRect(0, 0, w, h);
    const maxDim = Math.max(w, h);
    for (const b of blobs) {
      const cx = (b.x + Math.sin(t * b.sx) * 0.08) * w;
      const cy = (b.y + Math.cos(t * b.sy) * 0.07) * h;
      const rad = b.r * maxDim;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, b.color);
      g.addColorStop(1, "rgba(8, 11, 17, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    requestAnimationFrame(render);
  };
  requestAnimationFrame(render);
})();

// Video chapter buttons
(function initVideoChapters() {
  const video = document.getElementById("showcaseVideo");
  const btns = Array.from(document.querySelectorAll(".chapter-btn"));
  if (!video || btns.length === 0) return;

  btns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const sec = Number(btn.getAttribute("data-time") || "0");
      video.currentTime = sec;
      void video.play();
      btns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
    });
  });

  video.addEventListener("timeupdate", () => {
    const cur = video.currentTime;
    let activeIdx = 0;
    btns.forEach((btn, idx) => {
      if (cur >= Number(btn.getAttribute("data-time") || "0")) activeIdx = idx;
    });
    btns.forEach((b, idx) => b.classList.toggle("active", idx === activeIdx));
  });
})();

// Interactive 6-workspace showcase
(function initWorkspaces() {
  const DATA = {
    review: {
      title: "WYSIWYG 单页简历审阅台",
      desc: "默认打开待审岗位，支持按地区筛选与关键词搜索。左侧直接像 Word 一样点字改简历，支持曜石双栏、经典商务、通栏名片、学术极简 4 套模板、撤销重做、母版 Diff 对比回滚与 1:1 严格单页 A4 PDF 导出。",
      points: [
        "自动归纳冗长技能为 4 行紧凑分类，保留个人项目与演示链接",
        "支持删除移入「垃圾箱」（同步移出投递队列，3.5 秒内一键撤销）",
        "15 岗并发定制仅需约 35 秒，点开即现",
      ],
      img: "./public/screenshots/02_review_workbench.png",
    },
    data: {
      title: "全库岗位大盘与多源采集",
      desc: "整合 16 类公开校招/实习渠道、Edge 伴侣扩展与手动推文拆分，支持来源筛选（含固定「手动录入」）、双轴入库趋势图、免费企业风控背调与数据源账号 / HR 邀请中心。",
      points: [
        "本地确定性规则初筛打分，透明可控、0 API Key 消耗",
        "审阅 / 投递 / 垃圾箱全局唯一去重，已存在岗位右下角可点击直达",
        "任意岗位一键点击「生成定制简历」，不受 60 分阈值限制",
      ],
      img: "./public/screenshots/03_data_dashboard.png",
    },
    queue: {
      title: "投递管线、月度日历与邮箱直投",
      desc: "横向四阶段投递旅程轨（待提交 → 已投递 → 笔试 → 面试/Offer），配套截止日期月度日历视图、网申字段一键复制栏与企业 HR 邮箱 SMTP 直投。",
      points: [
        "直观标记临近截止岗位，告别错过网申 DDL",
        "网申一键复制基础信息与定制 QA 话术，配合 Edge 插件只填不提交",
        "支持企业直投邮箱预览、自测发信与自动回写投递状态",
      ],
      img: "./public/screenshots/04_queue_tracks.png",
    },
    hub: {
      title: "空间总览星盘入口",
      desc: "打开应用即呈现六大核心模块与中央实时态势仪，支持深/浅双主题与多套配色方案、可选 120% 舒心大字模式、Ctrl+K 全局快捷命令面板与托盘角标。",
      points: [
        "0.8 秒乐观缓存闪屏启动，原生无边框桌面体验",
        "首次启动无需配 API Key，支持一键载入脱敏示例数据体验",
        "零第三方统计埋点，完全离线可控",
      ],
      img: "./public/screenshots/01_home_hub.png",
    },
    mobile: {
      title: "Cloudflare AES-256-GCM 零知识手机审阅",
      desc: "外出不在电脑前时，桌面端用 AES-256-GCM 在本地加密待审岗位并推送到自部署 Cloudflare Worker；手机浏览器输入本地口令在内存中实时解密审批，中转端全程只见密文。",
      points: [
        "支持手机扫码一键配对与后台定时自动拉取同步",
        "设备配对唯一性锁保护，防止口令与通道冲突",
        "审批结果自动回流桌面端投递队列",
      ],
      img: "./public/screenshots/04_relay_mobile.png",
    },
    insights: {
      title: "复盘漏斗与分组仪器舱设置",
      desc: "可视化追踪「采集 → 初筛 → 审阅 → 投递 → 面试」转化漏斗；设置页采用清晰左侧分组导航，涵盖多模型路由、批量简历母版上传、初筛规则、企业背调与垃圾箱。",
      points: [
        "支持一次批量上传多份 PDF/Word 简历母版自动融合与删档重算",
        "内置智谱免费模型与硅基流动 30 秒领 Key 引导",
        "全量开源代码配套 93 项后端单测与 CI 自动化发布流水线",
      ],
      img: "./public/screenshots/05_insights_river.png",
    },
  };

  const tabs = Array.from(document.querySelectorAll(".ws-tab"));
  const titleEl = document.getElementById("wsTitle");
  const descEl = document.getElementById("wsDesc");
  const pointsEl = document.getElementById("wsPoints");
  const imgEl = document.getElementById("wsImg");
  if (!titleEl || !descEl || !pointsEl || !imgEl) return;

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const key = tab.getAttribute("data-ws");
      const item = key && DATA[key];
      if (!item) return;
      tabs.forEach((t) => {
        t.classList.remove("active");
        t.setAttribute("aria-selected", "false");
      });
      tab.classList.add("active");
      tab.setAttribute("aria-selected", "true");
      titleEl.textContent = item.title;
      descEl.textContent = item.desc;
      pointsEl.innerHTML = item.points.map((p) => `<li>${p}</li>`).join("");
      imgEl.setAttribute("src", item.img);
      imgEl.setAttribute("alt", item.title);
    });
  });
})();

// Live GitHub Star count & latest release tag (non-blocking)
(async function syncGitHubMeta() {
  try {
    const res = await fetch("https://api.github.com/repos/LINK01LI/Nexstep");
    if (!res.ok) return;
    const data = await res.json();
    const badge = document.getElementById("ghStarsBadge");
    if (badge && typeof data.stargazers_count === "number") {
      badge.textContent = `★ ${data.stargazers_count}`;
    }
  } catch (_) {
    // ignore offline/rate-limit errors silently
  }
})();
