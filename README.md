# 念园 Nian Yuan

一座网上纪念园。

亲人的墓地常常散落在天南海北，平时很难去看看。念园给每一位逝去的人留一块碑，家人朋友无论身在何处，都可以随时来献一束花、点一支烛、上一炷香，留下想对 TA 说的话。

## 功能

- **立碑**：名字、生卒年、墓志铭、现实中的安葬地点、生平往事、立碑人
- **祭奠**：献花、点烛（亮 24 小时）、上香（燃 1 小时），碑前能看到此刻燃着的蜡烛
- **留言**：在碑下写想说的话，署上名字
- **日子**：首页显示距离清明的天数；填了完整去世日期的碑会显示忌日倒计时
- **搜索**：按名字、墓志铭、地点查找
- **移除**：立碑人可以移除自己的碑；留言人和立碑人可以删除留言（凭浏览器里保存的编辑密钥，无需注册账号）

## 运行

需要 Node.js 22.13 或更高版本，不需要安装任何依赖。

```bash
npm start
# 打开 http://localhost:3000
```

数据保存在 `data/nianyuan.db`（SQLite）。可以用环境变量修改：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `DB_PATH` | `data/nianyuan.db` | 数据库文件位置 |

### Docker

```bash
docker build -t nianyuan .
docker run -p 3000:3000 -v nianyuan-data:/data nianyuan
```

## 结构

```
server.js         HTTP 服务器 + JSON API + SQLite
public/index.html 页面
public/app.js     前端逻辑
public/style.css  样式（自动适配浅色 / 深色模式）
```

### API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/memorials?q=` | 列出纪念碑（可搜索） |
| POST | `/api/memorials` | 立碑，返回 `id` 和 `editKey` |
| GET | `/api/memorials/:id` | 一座碑的详情和留言 |
| DELETE | `/api/memorials/:id` | 移除（请求头 `X-Edit-Key`） |
| POST | `/api/memorials/:id/tributes` | 献花 / 点烛 / 上香 / 留言，`kind` 为 `flower` `candle` `incense` `message` |
| DELETE | `/api/memorials/:id/tributes/:tid` | 删除留言（请求头 `X-Edit-Key`） |

## 之后可以做的

- 上传遗照和老照片
- 在地图上标出每座碑在现实中的墓地位置
- 清明、忌日前提醒亲友
- 家族空间：一个家族的长辈放在同一处
- 账号体系和内容审核
