FROM python:3.13-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY seed ./seed
RUN useradd -u 10001 -M dziennik && mkdir /data && chown dziennik /data && chmod -R a+rX /srv
USER dziennik
ENV PYTHONUNBUFFERED=1
VOLUME /data
EXPOSE 8420
HEALTHCHECK --interval=60s --timeout=4s CMD python -c "import urllib.request as u;u.urlopen('http://127.0.0.1:8420/healthz')"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8420", "--no-server-header"]
