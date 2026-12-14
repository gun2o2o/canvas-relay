FROM python:3.12-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd -M -u 10001 story
COPY voxel_models.py ./
RUN python voxel_models.py
COPY voxel_agent.py voxel_motion.py voxel_vision.py main.py workflow.py bridge.py canvas_art.py access.py gallery_store.py run_trace.py puzzle_studio.py journal_studio.py journal_calendar.py motif_composer.py login.html ./
COPY assets/landscape-style.png ./assets/landscape-style.png
COPY static ./static
RUN mkdir -p /data && chown story /data
USER story
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
