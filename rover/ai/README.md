# AI on the rover

`hydrorover_ai.py` classifies a lettuce photo with the exported model and sends the photo and result to the dashboard.
With no signal, it keeps them on the SD card and sends them later.

How to train and export the model: [ml/README.md](../../ml/README.md). Request format: [docs/ROVER-PROTOCOL.md §3](../../docs/ROVER-PROTOCOL.md).

```bash
sudo apt install -y python3-picamera2
python3 -m venv --system-site-packages ~/hydrorover/venv
~/hydrorover/venv/bin/pip install -r requirements-pi.txt
mkdir -p ~/hydrorover/model     # copy hydrorover_lettuce.onnx and model.json here
~/hydrorover/venv/bin/python hydrorover_ai.py --camera --send http://<dashboard>:5080 --plant L-A01-03 --station S03
```
