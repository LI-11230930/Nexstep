export interface VideoChapter {
  label: string;
  time: number;
  desc: string;
}

export const VIDEO_CHAPTERS: VideoChapter[] = [
  { label: '开场破题', time: 0, desc: '告别云端传简历、按次收费与 AI 虚构' },
  { label: '空间总览', time: 4.2, desc: '16 渠道直连 · 0 Key 起步 · 35s 批量定制' },
  { label: '单页实时编辑', time: 10.0, desc: '所见即所得 A4 灯箱与确定性反幻觉对齐' },
  { label: '4 套高转化模板', time: 16.9, desc: '曜石双栏 / 经典商务 / 通栏名片 / 学术极简' },
  { label: '采岗与投递管线', time: 22.5, desc: '全库零重复收录与四阶段截止日历追踪' },
  { label: '零门槛与手机审阅', time: 28.2, desc: '智谱 30 秒免费配置与 AES-256-GCM 跨端解密' },
];

export type TemplateId = 'obsidian' | 'classic' | 'banner' | 'minimal';

export interface ResumeTemplateSpec {
  id: TemplateId;
  name: string;
  audience: string;
  summary: string;
  accentHex: string;
  features: string[];
}

export const RESUME_TEMPLATES: ResumeTemplateSpec[] = [
  {
    id: 'obsidian',
    name: '曜石双栏',
    audience: '互联网研发 / 数据分析 / 人工智能岗首选',
    summary: '左侧深曜石边栏稳重呈现教育、证书与 4 行紧凑技能栈，右侧留白充足聚焦实习量化成果与项目链接。',
    accentHex: '#3B82F6',
    features: ['左侧深色视觉锚点', '4 行技能紧凑归纳', '支持在线 Demo 外链高亮'],
  },
  {
    id: 'classic',
    name: '经典商务',
    audience: '综合管理管培 / 金融 / 财务 / 国央企',
    summary: '传统稳重单栏结构配深藏青页眉分割线，在国央企网申系统、HR 线下打印与 PDF 机器解析中兼容性极高。',
    accentHex: '#1D4ED8',
    features: ['ATS 机读友好排版', '清晰教育与资质置顶', '稳重衬线分隔比例'],
  },
  {
    id: 'banner',
    name: '通栏名片',
    audience: '产品经理 / 商业分析 / 增长运营',
    summary: '顶部渐层名片条强化求职目标与个人优势摘要，帮助业务团队主管在 6 秒内抓取核心项目抓手与指标增量。',
    accentHex: '#10B981',
    features: ['顶部高辨识个人名片', '目标岗位重排亮点前置', '均衡展示实习与自研项目'],
  },
  {
    id: 'minimal',
    name: '学术极简',
    audience: '算法科研 / 解决方案 / 研究生校招',
    summary: '克制的极简中心对齐抬头与纯粹黑白灰层级，用最大页边距密度容纳严谨的工程细节、课程与论文实践。',
    accentHex: '#F59E0B',
    features: ['高信息密度严谨排布', '严格 1122px 单页不溢出', '支持所见即所得直接微调'],
  },
];

export interface WorkspaceItem {
  id: string;
  tab: string;
  title: string;
  desc: string;
  points: string[];
  img: string;
  isMobile?: boolean;
}

export const WORKSPACES: WorkspaceItem[] = [
  {
    id: 'review',
    tab: '单页简历审阅台',
    title: 'WYSIWYG 单页简历审阅台与反幻觉透镜',
    desc: '默认打开待审岗位，支持按地区筛选与关键词搜索。左侧直接像 Word 一样点字改简历，支持 4 套模板切换、撤销重做、母版 Diff 对比回滚与严格 1:1 单页 A4 PDF 导出。',
    points: [
      '确定性反幻觉核验引擎拦截母版外虚构数字与未取得证书',
      '自动将 20+ 杂乱技能词条归纳为 4 行专业分类，保留项目 Demo 链接',
      '支持删除移入垃圾箱（同步撤出投递队列，3.5 秒内一键撤销）',
    ],
    img: './screenshots/v14_review_dark.png',
  },
  {
    id: 'data',
    tab: '全库岗位大盘',
    title: '16 渠道采岗入库与本地规则 0 Key 初筛',
    desc: '统一整合公开校招源、Edge 伴侣扩展采集与手动推文智能拆分。支持固定「手动录入」来源筛选、双轴趋势对比、免费企业风控背调以及任意岗位一键生成定制简历。',
    points: [
      '审阅、投递与垃圾箱跨表全局去重，重复入库自动合并并可点击直达',
      '本地规则初筛打分透明可配置，全程 0 API Key / 0 Token 消耗',
      '人工发起生成定制简历可绕过 60 分阈值与过滤词直接处理高意愿岗位',
    ],
    img: './screenshots/v14_data_dark.png',
  },
  {
    id: 'queue',
    tab: '投递管线与日历',
    title: '四阶段旅程轨、DDL 地平线与邮箱直投',
    desc: '把待提交、已投递、笔试中与面试 / Offer 串联在同一水平旅程轨中，顶部实时置顶截止日平线，配套月度日历视图、网申字段一键复制与企业 HR 邮箱直投。',
    points: [
      '网申快捷复制条一键复制姓名、院校专业、常用邮箱与定制 QA 话术',
      'Edge 伴侣扩展读取本地队列实现北森 / Moka 等系统辅助预填，绝不代点提交',
      '支持企业直投邮箱发信前预览、自测验证与投递状态自动流转',
    ],
    img: './screenshots/v14_queue_dark.png',
  },
  {
    id: 'hub',
    tab: '空间星盘入口',
    title: '空间星盘中枢 · 深/浅双主题与瞬时跳转',
    desc: '打开客户端即刻呈现六大核心模块与实时求职脉冲，内置深色矿石与浅色制图双主题及 4 套空间配色，支持 Ctrl + K 全局命令面板与 120% 舒心大字模式。',
    points: [
      '0.8 秒乐观缓存闪屏冷启动，独立 Windows 应用无需配置 Python 环境',
      '首次打开暂无 API Key 时，一键载入脱敏示范数据集完整体验全部链路',
      '支持 Windows 系统托盘最小化常驻与桌面通知提醒',
    ],
    img: './screenshots/v14_hub_dark.png',
  },
  {
    id: 'mobile',
    tab: '零知识手机审阅',
    title: 'Cloudflare Worker AES-256-GCM 跨端加密审阅',
    desc: '外出不在电脑前时，桌面端用 AES-256-GCM 在本地加密待审岗位并推送到你自部署的 Cloudflare Worker；手机浏览器输入本地口令在内存中实时解密审批，云端只见密文。',
    points: [
      '设备配对账号独立锁定与 Bearer PBKDF2 校验，防止同口令误拉取',
      '手机端支持 15 秒 / 5 分钟可选定时拉取与一键审批回传桌面队列',
      '所有密码与口令仅保留在本地浏览器与桌面端，服务端永不触碰明文',
    ],
    img: './screenshots/v14_mobile_relay.png',
    isMobile: true,
  },
  {
    id: 'insights',
    tab: '复盘洞察与设置',
    title: '求职转化长河与 30 秒新手模型指引',
    desc: '横向转化漏斗精准定位收集 → 初筛 → 定制 → 投递 → 面试瓶颈；设置中心按直觉划分为 6 大子舱，支持批量上传多份 PDF/Word 母版自动融合，内置智谱免费模型引导。',
    points: [
      '支持多份个人旧简历（PDF/Word）一次批量上传智能融合，删档自动重算',
      '30 秒免费接入智谱 glm-4-flash，或直接复制提示词到豆包/Kimi 网页版',
      '全套开源代码通过 GitHub Actions 自动化单测与 Windows 签名校验发布',
    ],
    img: './screenshots/v14_insights_dark.png',
  },
];
