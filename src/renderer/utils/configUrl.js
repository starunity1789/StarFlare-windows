// 这个是发布视频的配置，获取状态的配置在getLoginInfo.js中
/**
 * index: 登录地址
 * upload: 上传视频地址
 * useragent: 用户代理
 * listIndex: 列表页地址
 */
export default {
  抖音: {
    index: "https://creator.douyin.com/creator-micro/home",
    upload: "https://creator.douyin.com/creator-micro/content/post/video?enter_from=publish_page",
    useragent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
    listIndex: "https://creator.douyin.com/creator-micro/content/manage",
  },
  视频号: {
    index: "https://channels.weixin.qq.com/platform",
    upload: "https://channels.weixin.qq.com/platform/post/create",
    useragent: "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF",
    listIndex: "https://channels.weixin.qq.com/platform/post/list",
  },
  哔哩哔哩: {
    index: "https://member.bilibili.com/platform/home",
    upload: "https://member.bilibili.com/platform/upload/video/frame/",
    useragent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
    listIndex: "https://member.bilibili.com/platform/upload-manager/article",
  },
  快手: {
    index: "https://cp.kuaishou.com/profile",
    upload: "https://cp.kuaishou.com/article/publish/video?tabType=1",
    useragent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
    listIndex: "https://cp.kuaishou.com/article/manage/video",
  },
  小红书: {
    index: "https://creator.xiaohongshu.com/new/home",
    
    upload: "https://creator.xiaohongshu.com/publish/publish?from=menu&target=video",
    useragent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
    listIndex: "https://creator.xiaohongshu.com/new/note-manager",
  },
  掘金: {
    index: "https://juejin.cn/login",
    upload: "https://juejin.cn/editor/drafts/new",
    useragent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
    listIndex: "https://juejin.cn/creator/content/article/essays?status=published",
  },

};
