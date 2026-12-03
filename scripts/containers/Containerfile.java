FROM docker.io/library/alpine:3.22

RUN sed -i 's|https://dl-cdn.alpinelinux.org/alpine|https://mirrors.tuna.tsinghua.edu.cn/alpine|g' /etc/apk/repositories \
    && apk add --no-cache openjdk21-jdk git vim nano \
    && adduser -D -u 1000 student \
    && mkdir -p /workspace \
    && chown student:student /workspace

COPY inspector/cq-inspector-linux-amd64 /opt/cq-inspector/bin/cq-inspector
RUN chmod 755 /opt/cq-inspector/bin/cq-inspector

USER student
WORKDIR /workspace
ENV HOME=/home/student JAVA_HOME=/usr/lib/jvm/java-21-openjdk
ENV PATH=$JAVA_HOME/bin:$PATH
CMD ["/bin/sh"]
