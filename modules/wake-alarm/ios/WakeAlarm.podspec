Pod::Spec.new do |s|
  s.name           = 'WakeAlarm'
  s.version        = '1.0.0'
  s.summary        = 'Alarm playback that rings in silent mode and follows headphones'
  s.description    = 'Native alarm playback for WakePoint'
  s.author         = ''
  s.homepage       = 'https://example.com'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.swift_version  = '5.9'

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }
  s.frameworks = 'AVFoundation', 'AudioToolbox'
  s.source_files = '**/*.{h,m,mm,swift}'
end
