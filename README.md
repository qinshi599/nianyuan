# 念园

一条思念河，两岸都是想念的人。为逝去的亲人立一块碑，常回来看看。

念园是一个像游戏一样的网上纪念园：提着灯笼走进园子，献花、点烛、上香、扫墓，在思念树上挂纸条，在河上放河灯。来访的人只要留个名字，不用注册登录。

## 目录

- `claude-ai/nianyuan.html`：游戏页面本身。claude.ai 上的版本和网站版用的是同一个文件。
- `public/claude-shim.js`：让页面在自己的网站上运行的小桥接层，把数据读写和「谁在园中」接到下面的服务器。
- `server.js`：服务器。零依赖，用 Node 自带的 SQLite 存数据，用 SSE 实时同步。

## 本地运行

需要 Node 22.13 或更高版本。

```bash
npm start
# 打开 http://localhost:3000
```

数据默认存在 `data/nianyuan.db`，可以用 `DB_PATH` 改位置，用 `PORT` 改端口。

## 部署到 Oracle 云（免费）

在 Oracle 云上创建一台 **Ubuntu 24.04** 服务器，在安全列表里放行 80 和 443 端口，然后在服务器上运行：

```bash
curl -fsSL https://raw.githubusercontent.com/qinshi599/nianyuan/main/deploy/oracle-setup.sh | sudo bash
```

脚本会装好 Node.js 和 Caddy，设置开机自启，配置好 HTTPS，最后打印出网址。以后想更新到最新版本，再运行一次同样的命令就行。数据存在 `/var/lib/nianyuan/`。

## 用 Docker 部署

任何能跑 Docker 并且有**持久磁盘**的平台都可以（比如 Fly.io、Railway、Render，或者一台云服务器）。把磁盘挂到容器的 `/data` 目录，数据库就不会因为重新部署而丢失。

```bash
docker build -t nianyuan .
docker run -p 3000:3000 -v nianyuan-data:/data nianyuan
```

## 规则

- 不需要账号。每个浏览器第一次打开时会生成一个随机身份，存在本机。
- 只有建园的人能改园子、往园子里立碑、删碑。
- 任何人都能祭拜和写纸条，但要先留个名字。
- 服务器会检查每次写入的权限和大小，并限制频率。
