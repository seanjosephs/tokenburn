#!/usr/bin/env python3
"""Drive a macOS guest that has no reachable network.

Host-to-guest traffic over tart's vmnet bridge returns EHOSTUNREACH on this
setup, and both documented workarounds need root the caller may not have
(softnet wants passwordless sudo; `tart exec` wants a guest agent the vanilla
images do not run). So nothing inside the guest can be reached over IP.

What IS reachable is the guest's own framebuffer: `tart run --vnc-experimental`
publishes it on the HOST's loopback, which no bridge touches. This drives that:
click, type, drag, screenshot. Results come back through `--dir`, a shared
folder the guest writes into and the host reads, so nothing depends on reading
pixels.

Standard library only, on purpose — this has to run on a bare machine.

    tart run VM --vnc-experimental --dir="share:/path/to/share"
    # tart prints: vnc://:PASSWORD@127.0.0.1:PORT
    ./vnc.py PORT PASSWORD shot out.png
    ./vnc.py PORT PASSWORD click 822 737
    ./vnc.py PORT PASSWORD type 'bash "/Volumes/My Shared Files/share/run.sh"'
"""
import socket, struct, sys, time, zlib


def des_encrypt(key8, block8):
    # VNC auth: DES with each key byte's bits reversed. Pure-python DES.
    PC1=[57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,
         63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4]
    PC2=[14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,
         41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32]
    IP=[58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,
        57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7]
    FP=[40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,
        36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25]
    E=[32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,
       22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1]
    P=[16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25]
    SB=[[14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,
         4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
        [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,
         0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
        [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,
         13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
        [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,
         10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
        [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,
         4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
        [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,
         9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
        [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,
         1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
        [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,
         7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11]]
    SHIFT=[1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1]
    def bits(bs): return [(b>>(7-i))&1 for b in bs for i in range(8)]
    def tobytes(b): return bytes(sum(b[i+j]<<(7-j) for j in range(8)) for i in range(0,len(b),8))
    def perm(b,t): return [b[i-1] for i in t]
    k=bits(key8); kp=perm(k,PC1); C,D=kp[:28],kp[28:]; ks=[]
    for s in SHIFT:
        C=C[s:]+C[:s]; D=D[s:]+D[:s]; ks.append(perm(C+D,PC2))
    m=perm(bits(block8),IP); L,R=m[:32],m[32:]
    for r in range(16):
        er=perm(R,E); x=[er[i]^ks[r][i] for i in range(48)]; o=[]
        for i in range(8):
            c=x[i*6:i*6+6]; row=c[0]*2+c[5]; col=c[1]*8+c[2]*4+c[3]*2+c[4]
            v=SB[i][row*16+col]; o+=[(v>>(3-j))&1 for j in range(4)]
        f=perm(o,P); L,R=R,[L[i]^f[i] for i in range(32)]
    return tobytes(perm(R+L,FP))


def connect(host, port, password):
    s=socket.create_connection((host,port),10); s.settimeout(20)
    s.recv(12); s.sendall(b"RFB 003.008\n")
    n=s.recv(1)[0]; types=s.recv(n)
    s.sendall(bytes([2])); chal=s.recv(16)
    key=bytes(int(f"{b:08b}"[::-1],2) for b in password.encode()[:8].ljust(8,b"\0"))
    s.sendall(des_encrypt(key,chal[:8])+des_encrypt(key,chal[8:]))
    assert struct.unpack(">I",s.recv(4))[0]==0, "auth failed"
    s.sendall(bytes([1]))
    hdr=b""
    while len(hdr)<24: hdr+=s.recv(24-len(hdr))
    w,h=struct.unpack(">HH",hdr[:4])
    bpp,depth,big,true = hdr[4],hdr[5],hdr[6],hdr[7]
    rmax,gmax,bmax = struct.unpack(">HHH",hdr[8:14])
    rs,gs,bs = hdr[14],hdr[15],hdr[16]
    nlen=struct.unpack(">I",hdr[20:24])[0]   # name length is IN the 24-byte ServerInit
    name=b""
    while len(name)<nlen: name+=s.recv(nlen-len(name))
    return s,w,h,dict(bpp=bpp,depth=depth,big=big,true=true,rs=rs,gs=gs,bs=bs,
                      rmax=rmax,gmax=gmax,bmax=bmax),name.decode(errors="replace")

def recvn(s,n):
    b=bytearray()
    while len(b)<n:
        c=s.recv(min(1<<20,n-len(b)))
        if not c: raise EOFError("closed")
        b+=c
    return bytes(b)

def capture(s,w,h,pf,path,region=None):
    # Raw, plus the pseudo-encodings VZ's VNC server expects a client to declare.
    # Advertising raw alone made the server log a FIXME and terminate the VM.
    encs=[0,-223,-239]
    s.sendall(struct.pack(">BBH",2,0,len(encs))+b"".join(struct.pack(">i",e) for e in encs))
    s.sendall(struct.pack(">BBHHHH",3,0,0,0,w,h))                  # full update
    msg=recvn(s,1)[0]
    assert msg==0, f"unexpected msg {msg}"
    recvn(s,1); nrect=struct.unpack(">H",recvn(s,2))[0]
    px=bytearray(w*h*3)
    for _ in range(nrect):
        x,y,rw,rh,enc=struct.unpack(">HHHHi",recvn(s,12))
        Bpp=pf['bpp']//8
        if enc==-239:                      # Cursor pseudo-encoding: pixels + 1bpp mask
            recvn(s, rw*rh*Bpp + ((rw+7)//8)*rh); continue
        if enc==-223:                      # DesktopSize: no payload
            continue
        if enc!=0:
            raise SystemExit(f"unhandled encoding {enc}")
        data=recvn(s,rw*rh*Bpp)
        if Bpp==4 and pf['true'] and pf['rmax']==pf['gmax']==pf['bmax']==255:
            # 32-bit true colour: pull each channel out with a stride slice. The
            # per-pixel loop below takes tens of seconds on a 1920x1200 frame.
            off=(lambda sh: 3-sh//8) if pf['big'] else (lambda sh: sh//8)
            rgb=bytearray(rw*rh*3)
            rgb[0::3]=data[off(pf['rs'])::4]; rgb[1::3]=data[off(pf['gs'])::4]; rgb[2::3]=data[off(pf['bs'])::4]
            for row in range(rh):
                d=((y+row)*w+x)*3
                px[d:d+rw*3]=rgb[row*rw*3:(row+1)*rw*3]
            continue
        for row in range(rh):
            for col in range(rw):
                o=(row*rw+col)*Bpp
                v=int.from_bytes(data[o:o+Bpp],'big' if pf['big'] else 'little')
                r=(v>>pf['rs'])&pf['rmax']; g=(v>>pf['gs'])&pf['gmax']; b=(v>>pf['bs'])&pf['bmax']
                d=((y+row)*w+(x+col))*3
                if d+2 < len(px): px[d],px[d+1],px[d+2]=r&0xff,g&0xff,b&0xff
    if region:                              # crop to X0 Y0 X1 Y1
        x0,y0,x1,y1=region
        px=b"".join(bytes(px[(r*w+x0)*3:(r*w+x1)*3]) for r in range(y0,y1))
        w,h=x1-x0,y1-y0
    raw=b"".join(b"\x00"+bytes(px[r*w*3:(r+1)*w*3]) for r in range(h))
    def chunk(t,d):
        c=t+d; return struct.pack(">I",len(d))+c+struct.pack(">I",zlib.crc32(c)&0xffffffff)
    png=(b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",w,h,8,2,0,0,0))
         +chunk(b"IDAT",zlib.compress(raw,6))+chunk(b"IEND",b""))
    open(path,"wb").write(png)
    return w,h

# ---- input ------------------------------------------------------------------

def ptr(s, x, y, mask=0):
    s.sendall(struct.pack(">BBHH", 5, mask, x, y)); time.sleep(0.05)

def click(s, x, y):
    ptr(s, x, y, 0); ptr(s, x, y, 1); time.sleep(0.1); ptr(s, x, y, 0); time.sleep(0.5)

def drag(s, x1, y1, x2, y2, steps=25):
    ptr(s, x1, y1, 0); ptr(s, x1, y1, 1)
    for i in range(1, steps + 1):
        ptr(s, x1 + (x2 - x1) * i // steps, y1 + (y2 - y1) * i // steps, 1)
    ptr(s, x2, y2, 1); ptr(s, x2, y2, 0)

def dclick(s, x, y):
    ptr(s, x, y, 0)
    for _ in range(2):
        ptr(s, x, y, 1); time.sleep(0.04); ptr(s, x, y, 0); time.sleep(0.06)
    time.sleep(0.5)

def sdrag(s, x1, y1, x2, y2, steps=40):
    # Press, hold, move, hover, release. drag() is too quick for Finder to take
    # a file and for a scrollbar thumb to follow; this is how scrolling works
    # here at all, because the scroll wheel does not reach this server.
    ptr(s, x1, y1, 0); time.sleep(0.2); ptr(s, x1, y1, 1); time.sleep(0.4)
    for i in range(1, steps + 1):
        ptr(s, x1 + (x2 - x1) * i // steps, y1 + (y2 - y1) * i // steps, 1); time.sleep(0.03)
    time.sleep(0.8); ptr(s, x2, y2, 1); time.sleep(0.3); ptr(s, x2, y2, 0)

def _key(s, ks, down):
    s.sendall(struct.pack(">BBHI", 4, 1 if down else 0, 0, ks)); time.sleep(0.02)

def tap(s, ks, d=0.035):
    _key(s, ks, True); time.sleep(d); _key(s, ks, False); time.sleep(d)

SHIFT_L = 0xffe1

# Characters a US layout only produces with shift held. Sending the shifted
# keysym alone is not enough: the server maps the keycode, and without the
# modifier the guest receives the UNSHIFTED character. Every command this
# harness typed before this was fixed arrived lowercased -- which went unnoticed
# only because macOS paths are case-insensitive, so `/Volumes/My Shared Files`
# still resolved. A command containing $ or " did not survive at all.
NEEDS_SHIFT = set('ABCDEFGHIJKLMNOPQRSTUVWXYZ~!@#$%^&*()_+{}|:"<>?')

def type_text(s, txt):
    for ch in txt:
        if ch == "\n": tap(s, 0xff0d, 0.08)
        elif ch == "\t": tap(s, 0xff09)
        elif ch in NEEDS_SHIFT:
            _key(s, SHIFT_L, True); time.sleep(0.02)
            tap(s, ord(ch))
            _key(s, SHIFT_L, False); time.sleep(0.02)
        else: tap(s, ord(ch))


KEYS = {"Return": 0xff0d, "Tab": 0xff09, "Escape": 0xff1b, "BackSpace": 0xff08,
        "Down": 0xff54, "Up": 0xff52, "Left": 0xff51, "Right": 0xff53, "space": 0x20}
CONTROL_L = 0xffe3

# NOTE: keyboard shortcuts using Command do NOT reach this server. Cmd+Space was
# tried with Meta_L (0xffe7), Super_L (0xffeb) and Alt_L (0xffe9); Spotlight
# never opened for any of them. So there is no "open an app by name" here, and
# raising a window means clicking it. See README for the Dock coordinates.
# Control DOES reach it (ctrl c interrupts a command), and so do the named keys
# above. The scroll wheel (pointer buttons 4 and 5) does not: drag a scrollbar.


USAGE = ("usage: vnc.py PORT PASSWORD {shot OUT.png [X0 Y0 X1 Y1] | click X Y | dclick X Y | "
         "drag X1 Y1 X2 Y2 | sdrag X1 Y1 X2 Y2 | type CMD | text TEXT | key NAME [N] | "
         "ctrl KEY | run X Y CMD}")

if __name__ == "__main__":
    if len(sys.argv) < 4: sys.exit(USAGE)
    port, pw, action = int(sys.argv[1]), sys.argv[2], sys.argv[3]
    s, w, h, pf, name = connect("127.0.0.1", port, pw)
    print(f"connected {w}x{h} '{name}'")
    a = sys.argv[4:]
    if action == "shot":
        capture(s, w, h, pf, a[0], [int(v) for v in a[1:5]] if len(a) >= 5 else None); print("wrote", a[0])
    elif action == "click":
        click(s, int(a[0]), int(a[1])); print("clicked")
    elif action == "dclick":
        dclick(s, int(a[0]), int(a[1])); print("double-clicked")
    elif action == "sdrag":
        sdrag(s, *[int(v) for v in a[:4]]); print("dragged slowly")
    elif action == "text":                  # type without pressing Return
        time.sleep(0.3); type_text(s, a[0]); print("typed")
    elif action == "key":
        for _ in range(int(a[1]) if len(a) > 1 else 1):
            tap(s, KEYS.get(a[0], ord(a[0][0])), 0.05)
        print("key", a[0])
    elif action == "ctrl":
        _key(s, CONTROL_L, True); time.sleep(0.05); tap(s, ord(a[0][0]), 0.05); _key(s, CONTROL_L, False)
        print("ctrl-" + a[0])
    elif action == "drag":
        drag(s, *[int(v) for v in a[:4]]); print("dragged")
    elif action == "type":
        time.sleep(0.3); type_text(s, a[0] + "\n"); print("typed")
    elif action == "run":
        # Click to focus, then type. The click target matters: see README.
        click(s, int(a[0]), int(a[1])); time.sleep(0.6)
        type_text(s, a[2] + "\n"); print("ran")
    else:
        sys.exit(USAGE)
    time.sleep(0.8)
