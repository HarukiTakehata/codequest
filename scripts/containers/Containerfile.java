FROM docker.io/library/alpine:3.22

RUN sed -i 's|https://dl-cdn.alpinelinux.org/alpine|https://mirrors.tuna.tsinghua.edu.cn/alpine|g' /etc/apk/repositories \
    && apk add --no-cache openjdk21-jdk git vim nano \
    && adduser -D -u 1000 student \
    && mkdir -p /workspace \
    && chown student:student /workspace

# 仅裁剪文档/帮助/桌面库；保留语法高亮所需的 syntax/autoload/ftplugin/indent/colors。
# 保留 jmods、ct.sym、modules、server：它们属于开发工具链，不属于 doc/help/桌面库。
RUN find /usr/share/vim -type d -name doc -prune -exec rm -rf {} + \
    && rm -f /usr/lib/jvm/java-21-openjdk/lib/libawt_xawt.so \
        /usr/lib/jvm/java-21-openjdk/lib/libfontmanager.so \
        /usr/lib/jvm/java-21-openjdk/lib/libjavajpeg.so \
        /usr/lib/jvm/java-21-openjdk/lib/libjawt.so \
        /usr/lib/jvm/java-21-openjdk/lib/libjsound.so \
        /usr/lib/jvm/java-21-openjdk/lib/liblcms.so \
        /usr/lib/jvm/java-21-openjdk/lib/libsplashscreen.so \
    && rm -f /usr/lib/libX11.so* /usr/lib/libXau.so* /usr/lib/libXdmcp.so* \
        /usr/lib/libXext.so* /usr/lib/libXi.so* /usr/lib/libXrender.so* \
        /usr/lib/libXtst.so* /usr/lib/libxcb.so* /usr/lib/libxcb-*.so* \
        /usr/lib/libasound.so* /usr/lib/libfreetype.so* /usr/lib/libgif.so* \
        /usr/lib/libjpeg.so* /usr/lib/liblcms2.so* /usr/lib/libpng16.so* \
        /usr/lib/libbrotli*.so* /usr/lib/libgraphite2.so* /usr/lib/libharfbuzz.so*

COPY inspector/cq-inspector-linux-amd64 /opt/cq-inspector/bin/cq-inspector
RUN chmod 755 /opt/cq-inspector/bin/cq-inspector

USER student
WORKDIR /workspace
ENV HOME=/home/student JAVA_HOME=/usr/lib/jvm/java-21-openjdk
ENV PATH=$JAVA_HOME/bin:$PATH
CMD ["/bin/sh"]
