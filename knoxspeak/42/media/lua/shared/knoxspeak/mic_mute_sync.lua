-- placed / car radio mic mute sync

local MODULE = "knoxspeak"
local COMMAND = "radioMic"
local MAX_DIST = 5 -- tiles, for players operating the radio from a distance (and lag)

local function addressOf(dd)
  local parent = dd:getParent()
  if not parent then return nil end

  if dd:isVehicleDevice() then
    -- car radio
    local vehicle = parent:getVehicle()
    if vehicle then
      return { vehicle = vehicle:getId(), part = parent:getId() }
    end
  elseif dd:isIsoDevice() then
    -- placed radio
    local sq = parent:getSquare()
    local index = parent:getObjectIndex()
    if sq and index >= 0 then
      return { x = sq:getX(), y = sq:getY(), z = sq:getZ(), index = index }
    end
  end
  return nil
end

local function resolve(args)
  if type(args) ~= "table" then return nil end
  if type(args.vehicle) == "number" and type(args.part) == "string" then
    -- car radio
    local vehicle = getVehicleById(args.vehicle)
    local part = vehicle and vehicle:getPartById(args.part)
    local dd = part and part:getDeviceData()
    if dd then
      return { dd = dd, x = vehicle:getX(), y = vehicle:getY(), z = vehicle:getZ(), vehicle = vehicle }
    end
  elseif type(args.x) == "number" and type(args.y) == "number" and type(args.z) == "number" and type(args.index) == "number" then
    -- placed radio
    local sq = getCell():getGridSquare(args.x, args.y, args.z)
    local objects = sq and sq:getObjects()
    if not objects or args.index < 0 or args.index >= objects:size() then return nil end
    local obj = objects:get(args.index)
    if not instanceof(obj, "IsoWaveSignal") then return nil end
    local dd = obj:getDeviceData()
    if dd then
      return { dd = dd, x = args.x + 0.5, y = args.y + 0.5, z = args.z }
    end
  end
  return nil
end

local function copyAddress(args, muted)
  if args.vehicle then
    return { vehicle = args.vehicle, part = args.part, muted = muted }
  end
  return { x = args.x, y = args.y, z = args.z, index = args.index, muted = muted }
end

if not isServer() then
  require "RadioCom/ISRadioAction"

  local vanillaPerform = ISRadioAction.performMuteMicrophone

  function ISRadioAction:performMuteMicrophone()
    vanillaPerform(self)
    if not isClient() then return end -- singleplayer
    local dd = self.deviceData
    local address = dd and addressOf(dd)
    if not address then return end
    sendClientCommand(self.character, MODULE, COMMAND, copyAddress(address, dd:getMicIsMuted()))
  end

  Events.OnServerCommand.Add(function(module, command, args)
    if module ~= MODULE or command ~= COMMAND then return end
    local radio = resolve(args)
    if radio then
      radio.dd:setMicIsMuted(args.muted == true)
    end
  end)
end

if isServer() then
  Events.OnClientCommand.Add(function(module, command, player, args)
    if module ~= MODULE or command ~= COMMAND then return end
    local radio = resolve(args)
    if not radio then return end

    if not (radio.vehicle and player:getVehicle() == radio.vehicle) then
      local dx, dy = player:getX() - radio.x, player:getY() - radio.y
      if dx * dx + dy * dy > MAX_DIST * MAX_DIST then return end
      if math.abs(player:getZ() - radio.z) > 1 then return end
    end

    local muted = args.muted == true
    radio.dd:setMicIsMuted(muted)
    sendServerCommand(MODULE, COMMAND, copyAddress(args, muted))
  end)
end
