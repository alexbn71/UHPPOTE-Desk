# Creates original-software.mdb: a small database in the format of the controllers' original Windows software
# (only the tables and columns UHPPOTE Desk reads), with invented data, for the import tests.
# Needs the Jet OLEDB provider, i.e. 32-bit Windows PowerShell:
#   C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe -File make-original-software-mdb.ps1
$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot 'original-software.mdb'
if (Test-Path $path) { Remove-Item $path }
$cs = "Provider=Microsoft.Jet.OLEDB.4.0;Data Source=$path;Jet OLEDB:Engine Type=5"
$cat = New-Object -ComObject ADOX.Catalog
[void]$cat.Create($cs)
$conn = $cat.ActiveConnection
function Exec($sql) { [void]$conn.Execute($sql) }

Exec 'CREATE TABLE t_b_Group (f_GroupID LONG, f_GroupNO LONG, f_GroupName TEXT(100))'
Exec 'CREATE TABLE t_b_Consumer (f_ConsumerID LONG, f_ConsumerNO TEXT(20), f_ConsumerName TEXT(50), f_CardNO DECIMAL(18,0), f_GroupID LONG, f_AttendEnabled BYTE, f_ShiftEnabled BYTE, f_DoorEnabled BYTE, f_BeginYMD DATETIME, f_EndYMD DATETIME, f_PIN LONG, f_PrivilegeTypeID LONG)'
Exec 'CREATE TABLE t_b_Controller (f_ControllerID LONG, f_ControllerNO LONG, f_ControllerSN LONG, f_Enabled BYTE, f_IP TEXT(50), f_PORT LONG, f_Note TEXT(50))'
Exec 'CREATE TABLE t_b_Door (f_DoorID LONG, f_ControllerID LONG, f_DoorNO BYTE, f_DoorName TEXT(50), f_DoorControl LONG, f_DoorDelay LONG, f_DoorEnabled LONG)'
Exec 'CREATE TABLE t_d_Privilege (f_ControllerID LONG, f_PrivilegeRecID LONG, f_DoorID LONG, f_ControlSegID LONG, f_ConsumerID LONG, f_DoorNO BYTE)'
Exec 'CREATE TABLE t_b_ControlSeg (f_ControlSegID LONG, f_ControlSegName TEXT(50), f_Monday BYTE, f_Tuesday BYTE, f_Wednesday BYTE, f_Thursday BYTE, f_Friday BYTE, f_Saturday BYTE, f_Sunday BYTE)'

Exec "INSERT INTO t_b_Group VALUES (1, 1, 'Produzione')"
Exec "INSERT INTO t_b_Group VALUES (2, 2, 'Uffici\Amministrazione')"
# the original software pads the employee number with spaces
Exec "INSERT INTO t_b_Consumer VALUES (1, '       101', 'Rossi Mario', 10058400, 1, 1, 0, 1, #2026-01-01#, #2099-12-31 23:59:00#, 0, 0)"
Exec "INSERT INTO t_b_Consumer VALUES (2, '       102', 'Bianchi Laura', 10058401, 2, 1, 0, 1, #2026-02-01#, #2030-06-30 23:59:00#, 1234, 0)"
Exec "INSERT INTO t_b_Consumer VALUES (3, '       103', 'Verdi Giuseppe', 20000003, 1, 1, 0, 1, #2026-01-01#, #2099-12-31 23:59:00#, 0, 0)"
Exec "INSERT INTO t_b_Consumer VALUES (4, '       104', 'Neri Anna', NULL, 0, 1, 0, 1, #2026-01-01#, #2099-12-31 23:59:00#, 0, 0)"
Exec "INSERT INTO t_b_Controller VALUES (1, 1, 423187770, 1, '', 60000, '')"
Exec "INSERT INTO t_b_Door VALUES (11, 1, 1, 'Ingresso principale', 3, 5, 1)"
Exec "INSERT INTO t_b_Door VALUES (12, 1, 2, 'Magazzino', 3, 5, 1)"
Exec "INSERT INTO t_b_Door VALUES (13, 1, 3, 'Ufficio', 3, 5, 1)"
Exec "INSERT INTO t_b_Door VALUES (14, 1, 4, 'Retro', 3, 5, 1)"
Exec "INSERT INTO t_d_Privilege VALUES (1, 1, 11, 1, 1, 1)"
Exec "INSERT INTO t_d_Privilege VALUES (1, 2, 12, 2, 1, 2)"
Exec "INSERT INTO t_d_Privilege VALUES (1, 3, 11, 1, 2, 1)"
Exec "INSERT INTO t_b_ControlSeg VALUES (2, 'Orario giornaliero', 1, 1, 1, 1, 1, 0, 0)"
$conn.Close()
Write-Output "written $path"
