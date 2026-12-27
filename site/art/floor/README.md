# The dining room's pictures

The kitchen app's table map (`src/components/kitchen/floor`) is drawn from pictures made here in 3D: the
room, the booths, tables and chairs (each unlit and under its lamp), the guests, the server and the chef in
every pose, the dishes and the flying ticket. The site only uses the finished pictures in `src/assets/floor`,
so this is needed only to change how something looks:

    python3.13 -m venv /tmp/floor && /tmp/floor/bin/pip install bpy==5.3.1 pillow numpy scipy
    /tmp/floor/bin/python render.py /tmp/floor/out     # half an hour or more; FAST=0.5 for a quick look
    /tmp/floor/bin/python pack.py /tmp/floor/out

`kit.py` has the materials, light, camera and furniture, `people.py` the people and the food, `room.py` the room.
