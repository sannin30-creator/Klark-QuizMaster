param([string]$Exe,[string]$Ico)
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System; using System.IO; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class IconEmbed {
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr BeginUpdateResource(string f, bool del);
 [DllImport("kernel32.dll", SetLastError=true)] static extern bool UpdateResource(IntPtr h, IntPtr type, IntPtr name, ushort lang, byte[] data, uint size);
 [DllImport("kernel32.dll", SetLastError=true)] static extern bool EndUpdateResource(IntPtr h, bool discard);
 static IntPtr R(int id) { return new IntPtr(id); }
 public static void Set(string exe,string ico){
   byte[] b=File.ReadAllBytes(ico); if(b.Length<6) throw new Exception("Invalid ICO");
   ushort count=BitConverter.ToUInt16(b,4); if(count<1) throw new Exception("ICO has no images");
   IntPtr h=BeginUpdateResource(exe,false); if(h==IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
   try {
     var group=new List<byte>(); group.AddRange(new byte[]{0,0,1,0,(byte)(count&255),(byte)(count>>8)});
     for(int i=0;i<count;i++){
       int o=6+i*16; byte w=b[o], ht=b[o+1], cc=b[o+2], res=b[o+3]; ushort planes=BitConverter.ToUInt16(b,o+4), bits=BitConverter.ToUInt16(b,o+6); uint bytes=BitConverter.ToUInt32(b,o+8), off=BitConverter.ToUInt32(b,o+12);
       byte[] img=new byte[bytes]; Buffer.BlockCopy(b,(int)off,img,0,(int)bytes); int id=i+1;
       if(!UpdateResource(h,R(3),R(id),1033,img,(uint)img.Length)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
       group.AddRange(new byte[]{w,ht,cc,res}); group.AddRange(BitConverter.GetBytes(planes)); group.AddRange(BitConverter.GetBytes(bits)); group.AddRange(BitConverter.GetBytes(bytes)); group.AddRange(BitConverter.GetBytes((ushort)id));
     }
     byte[] g=group.ToArray(); if(!UpdateResource(h,R(14),R(1),1033,g,(uint)g.Length)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
     if(!EndUpdateResource(h,false)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()); h=IntPtr.Zero;
   } finally { if(h!=IntPtr.Zero) EndUpdateResource(h,true); }
 }
}
"@
[IconEmbed]::Set((Resolve-Path $Exe).Path,(Resolve-Path $Ico).Path)
Write-Host "Icon embedded successfully."
