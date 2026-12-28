FROM quay.io/redhat-cop/python-kopf-s2i:v1.35 AS builder

# Switch to the root user to be able to copy files wherever and change their
# ownership to the non-root user.
USER root

# Copy the cost tracker's code and the Python client.
COPY 'cost-tracker/'                '/tmp/src'
COPY 'client/python/babylon_async'  '/tmp/src/vendor/babylon_async'

RUN dnf install --assumeyes @ruby && \
    gem install asciidoctor && \
    chown --recursive 1001  '/tmp/src' && \
    chgrp --recursive 0     '/tmp/src' && \
    chmod --recursive g+w   '/tmp/src'

# Build the operator as the non-root user, install the Python client and \
# remove the source code.
USER 1001

RUN /usr/libexec/s2i/assemble && \
    pip install --no-cache-dir  '/opt/app-root/src/vendor/babylon_async' && \
    rm --recursive --force      '/tmp/src'

CMD ["/usr/libexec/s2i/run"]
