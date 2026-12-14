FROM python:3.12-slim
WORKDIR /app
COPY server.py .
COPY public ./public
ENV PORT=8000 PYTHONUNBUFFERED=1
EXPOSE 8000
RUN useradd --system --uid 10001 appuser
USER appuser
CMD ["python","server.py"]
