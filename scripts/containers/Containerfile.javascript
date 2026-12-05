FROM docker.io/library/alpine:3.22

RUN sed -i 's|https://dl-cdn.alpinelinux.org/alpine|https://mirrors.tuna.tsinghua.edu.cn/alpine|g' /etc/apk/repositories \
    && apk add --no-cache nodejs npm git vim nano \
    && adduser -D -u 1000 student \
    && mkdir -p /workspace \
    && chown student:student /workspace

# 仅裁剪文档/帮助/桌面库；保留语法高亮所需的 syntax/autoload/ftplugin/indent/colors。
RUN find /usr/share/vim -type d -name doc -prune -exec rm -rf {} +

COPY inspector/cq-inspector-linux-amd64 /opt/cq-inspector/bin/cq-inspector
RUN chmod 755 /opt/cq-inspector/bin/cq-inspector

USER student
WORKDIR /workspace
ENV HOME=/home/student NODE_ENV=development
CMD ["/bin/sh"]
